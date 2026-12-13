# The operations that the fuzzer has in both languages.
import array, collections, fractions, itertools, sys, zlib
sys.path.insert(0, "../fuzz")
import target, twins
from target import P, log, show
class Value:
    def __init__(self, a): self.a = a
    def __add__(self, other): return "add", other
    def __invert__(self): return "invert"
    __lshift__ = __rshift__ = __add__
    def __eq__(self, other): return "eq"
    def __bool__(self): return False
    def __getitem__(self, key): return "abc"[key] if type(key) is int else key
class Slots:
    __slots__ = "a",
    x = property(lambda self: 4)
class List(list): pass
def generate():
    yield (yield 1)
    return 5
def started():
    next(result := generate())
    return result
samples = dict(none="None", small="0|1|2", int="-3|2**40|2**70", float="1.0|2.5|-0.0", str=r"''|'ab'|'\U0001f600z'", name="'a'|'x'", list="[]|[1, 2]|[1.0, None, [2]]|[1.5]", dict="{}|{'a': 1, 'x': [2.0]}|{1: 2}", set="set()|{1, 2}",
               writable="bytearray(b'abc')", instance="P(1)|Value(1)|Slots()", pyclass="Value|type('T', (), {})", type="Value|List", function="lambda: 1|lambda x: [x]|lambda x, y: (x, y)", error="KeyError(1)|StopIteration(2)",
               generator="generate()|started()", other="(1, [2])|b'ab'|frozenset('a')|1j|range(3)|iter([1])|len|int|List([1])|fractions.Fraction(1, 2)|collections.deque([1])|collections.Counter('aa')|array.array('i', [1])")
samples = {kind: [compile(text, "", "eval") for text in texts.split("|")] for kind, texts in samples.items()}
everything, show.deeply = sum(samples.values(), []), True
for function, (kinds, condition, python, script) in zip(J, twins.TABLE):
    first, *others = kinds.split()
    rehearse, results = eval(f"lambda a, b=None, c=None: ({condition}) and [caught(lambda: {python})]", vars(twins)), []
    for a in samples.get(first, everything):
        for codes in itertools.product([a], *([samples.get(kind, (a, everything[2])) for kind in others[:1]] + [everything[2:3]] * len(others[1:]))):
            if log.clear() or (rehearse(*map(eval, codes)) and not log):
                arguments = list(map(eval, codes))
                results.append(show((twins.caught(lambda: function(*arguments)), *arguments), 3))
    print(script.removeprefix("{ const result = a; ")[:40], len(results), zlib.crc32(ascii(results).encode()))
