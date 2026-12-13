# The order in which native objects let go of fields, slots, attributes and weak references.
import asyncio, collections, functools, io, pickle, types, typing, weakref, _thread, xml.etree.ElementTree as ET
class D:
    def __init__(s, n): s.n = n
    def __del__(s): out.append(s.n)
    def __call__(s, *a): pass
    seekable = readable = writable = lambda s: True
    closed = True
    def tell(s): return 0
    def write(s, x): pass
    def read(s, *a): return b''
    readline = read
    def __iter__(s): return s
    def __next__(s): raise StopIteration
M = dict(text=lambda c: c(D('f')), br=lambda c: c(D('f')), bw=lambda c: c(D('f')), rand=lambda c: c(D('f')), pair=lambda c: c(D('f'), D('g')), os=lambda c: c(0, D('f'), D('g')), exc=lambda c: c(D('f')), stop=lambda c: c(D('f')), exit=lambda c: c(D('f')),
  imp=lambda c: c(D('f'), name=D('g'), path=D('h')), attr=lambda c: c(D('f'), name=D('g'), obj=D('h')), name=lambda c: c(D('f'), name=D('g')), syn=lambda c: c(D('f'), (D('g'), D('h'), D('i'), D('j'))), part=lambda c: c(D('f'), D('g'), k=D('h')), od=lambda c: c(a=D('f')), dd=lambda c: c(D('f'), a=D('g')),
  sm=lambda c: c(D('f')), cm=lambda c: c(D('f')), prop=lambda c: c(D('f'), D('g'), D('h'), D('i')), lru=lambda c: c(D('f'), 1, False, D('g')), dq=lambda c: c([D('f')]), l=lambda c: c([D('f')]), t=lambda c: c([D('f')]), s=lambda c: c([D('f')]), d=lambda c: c(a=D('f')), el=lambda c: c(D('f'), a=D('g')),
  grp=lambda c: c('', [ValueError(D('f'))]), pk=lambda c: c(D('f')), upk=lambda c: c(D('f')), en=lambda c: c(D('f')), mp=lambda c: c(D('f'), D('g')), ga=lambda c: c(D('f'), D('g')), tv=lambda c: c('T', bound=D('f'), default=D('g')), nl=lambda c: c(D('f'), 1, D('g')), ref=lambda c: c(D, D('f')), loc=lambda c: c(), fut=lambda c: c(loop=L))
class L: get_debug = lambda: False
T = dict(text=io.TextIOWrapper, br=io.BufferedReader, bw=io.BufferedWriter, rand=io.BufferedRandom, pair=io.BufferedRWPair, os=OSError, exc=Exception, stop=StopIteration, exit=SystemExit, imp=ImportError, attr=AttributeError, name=NameError, syn=SyntaxError, part=functools.partial, od=collections.OrderedDict, dd=collections.defaultdict,
  sm=staticmethod, cm=classmethod, prop=property, lru=functools._lru_cache_wrapper, dq=collections.deque, l=list, t=tuple, s=set, d=dict, el=ET.Element, grp=ExceptionGroup, pk=pickle.Pickler, upk=pickle.Unpickler, en=enumerate, mp=map, ga=types.GenericAlias, tv=typing.TypeVar, nl=io.IncrementalNewlineDecoder, ref=weakref.ref, loc=_thread._local, fut=asyncio.Future)
for k, c in T.items():
    for kind in 'exact', 'sub', 'slots':
        out = []
        try:
            o = M[k](c if kind == 'exact' else type('S', (c,), {} if kind == 'sub' else {'__slots__': ('z', 'y')}))
        except TypeError as e: continue
        for n in 'xyz':
            try: object.__setattr__(o, n, D(n))
            except (AttributeError, TypeError): pass
        if isinstance(o, BaseException): o.__cause__ = ValueError(D('cause')); o.__context__ = ValueError(D('context')); o.__notes__ = D('notes')
        try: r = weakref.ref(o, lambda r: out.append('W'))
        except TypeError: pass
        out.clear(); del o
        print(k, kind, *out)
