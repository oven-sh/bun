"""What the values of one language are in the other."""
import array, collections, copy, dataclasses, datetime, decimal, enum, fractions, io, js, json, marshal, pathlib, pickle, re, struct, types
from js import kw, require
from table import J, check

same = J('x => x')
py = lambda text: eval(text)
kind = lambda value: type(value).__name__
Point = collections.namedtuple('Point', 'x y')
class Color(enum.IntEnum): RED = 1
class Text(str): pass
class Whole(int): pass
class Given:
    def __get__(self, instance, owner): return 0
class Plain:
    shared = 0
    def __init__(self): self.a, self._b = 1, 2
    @property
    def computed(self): return 3
class Shown:
    def __repr__(self): return 'repr'
    def __str__(self): return 'str'
class Indexable:
    def __index__(self): return 2
class Floating:
    def __float__(self): return 2.5
class Edges(collections.abc.Mapping):
    kind = 1
    def __getitem__(self, key): first, second = key
    def __iter__(self): return iter(())
    def __len__(self): return 0
    total = __len__
@dataclasses.dataclass
class Data: a: int; b: list

check(identity=r'''
[same(x) is x for x in ([], {}, set(), (1,), b'a', bytearray(), Plain, Plain(), len, kind, json, ..., NotImplemented, 1j, range(1))].count(False) ~ 0
js [[], {}, new Map, new Set, class {}, () => {}, new Date, /a/, Symbol(), new Uint8Array, Promise.resolve(), new Error, null, undefined, 1n].every(x => py("lambda x: x")(x) === x) ~ True
a = []; J('a => a.push(1)')(a); a ~ [1]
js const a = []; py("lambda a: a.append(1)")(a); a.length ~ 1
a = {}; J('a => { a.k = 1 }')(a); a ~ {'k': 1}
js const a = {}; py("lambda a: a.update(k=1)")(a); a.k ~ 1
a = bytearray(1); J('a => { a[0] = 7 }')(a); a ~ bytearray(b'\x07')
''', kinds=r'''
js ["1", "1.0", "2 ** 53", "-2 ** 70", "'a'", "True", "None", "[]", "()", "{}", "len", "Plain", "Plain()", "kind", "b''"].map(x => typeof py(x)).join() ~ 'number,number,bigint,bigint,string,boolean,undefined,object,object,object,function,function,object,function,object'
js [1, 1.5, -0, NaN, 2 ** 53, 1n, "a", true, undefined, null, [], {}, new Set, new Uint8Array, new Float64Array, new Date, class {}].map(x => kind(x)).join() ~ 'int,float,int,float,float,int,str,bool,NoneType,NoneType,list,dict,set,bytearray,array,datetime,type'
js ["[]", "()", "Point(1, 2)", "b''", "{}", "collections.deque()"].map(x => Array.isArray(py(x))) ~ [True, True, True, False, False, True]
js ["b''", "bytearray()", "array.array('B')"].map(x => py(x) instanceof Uint8Array) ~ [True, True, True]
js [py("set()") instanceof Set, py("KeyError()") instanceof Error, py("TypeError()") instanceof TypeError, py("len") instanceof Function, py("Plain()") instanceof Object, py("datetime.datetime.now()") instanceof Date] ~ [True, True, True, True, True, True]
isinstance(J('new Map'), dict), isinstance(J('new TypeError'), TypeError), isinstance(J('() => {}'), types.FunctionType), isinstance(J('new String'), str) ~ (True, True, True, True)
[isinstance(J(x), getattr(collections.abc, y)) for x, y in [('new Headers', 'Mapping'), ('[].values()', 'Iterator'), ('Promise.resolve()', 'Awaitable'), ('(function* () {})()', 'Generator'), ('new ArrayBuffer', 'Buffer'), ('new WeakSet', 'Container')]] ~ [True, True, True, True, True, True]
J('null') is None, J('null') == None, J('undefined') is None, {None: 1}[J('null')], repr(J('null')) ~ (True, True, True, 1, 'None')
''', numbers=r'''
same(1.0), same(-0.0), same(1e300), same([1.0])[0], J('a => [...a]')([1.0, 2]), J('a => ({a})')(2.0) ~ (1.0, -0.0, 1e+300, 1.0, [1.0, 2], {'a': 2.0})
js const a = py("2.0"); [a === 2, a + 1, a * .5, a | 0, String(a), Number.isInteger(a), Object.is(a, 2), [2].includes(a), new Set([2]).has(a), [5, 6, 7][a], JSON.stringify(a)] ~ [True, 3, 1, 2, '2', True, True, True, True, 7, '2']
js [py("2 ** 51 - 1") + 1 === 2 ** 51, py("2 ** 51") === 2n ** 51n, py("2 ** 53 + 1") === 9007199254740993n, py("2 ** 64") / 2n] ~ [True, True, True, 9223372036854775808]
J('5n') + 1, J('5n') == 5, hash(J('5n')), [0, 1][J('1n')], {1: 2}[J('1n')], J('5n') / 2, 'a' * J('2n') ~ (6, True, 5, 1, 2, 2.5, 'aa')
J('6 / 2'), J('7 / 2'), J('2 ** 31'), J('1e21'), J('Infinity'), range(J('6 / 2')) ~ (3, 3.5, 2147483648, 1e+21, inf, range(0, 3))
js [Number(py("Indexable()")), Number(py("Floating()")), Number(py("decimal.Decimal('1.5')")), Number(py("fractions.Fraction(1, 4)")), Math.max(py("Whole(3)"), 1), BigInt(py("Whole(3)")), [1, 2, 3].at(py("Indexable()"))] ~ [2, 2.5, 1.5, 0.25, 3, 3, 3]
js [Color.RED == 1, Color.RED + 1, Color.RED.name, Color(1) === Color.RED, `${Color.RED}`, JSON.stringify([Color.RED])] ~ [True, 2, 'RED', True, '1', '[1]']
int(J('new Number(3)')), float(J('new class { valueOf() { return 2.5 } }')), J('new Number(3)') + 1, J('new Boolean(false)') == False ~ (3, 2.5, 4, True)
''', strings=r'''
js [py("'\\U0001f600'").length, py("len")("\u{1f600}"), py("lambda s: s[0]")("\u{1f600}a") == "\u{1f600}", py("len")("\ud83d"), py("ascii")("\ud83d" + "\ude00")] ~ [2, 1, True, 1, "'\\U0001f600'"]
len(same('\ud83d' + '\ude00')), len('😀') ~ (2, 1)
J('(a, b) => a + b')('a' * 50, 'b' * 50)[49:51], {'ab': 1}[J('(a, b) => a + b')('a', 'b')], J('"é".repeat(2)').encode() ~ ('ab', 1, b'\xc3\xa9\xc3\xa9')
js const t = Text("ab"); [t.length, t + "c", `${t}`, t == "ab", t.toUpperCase(), t.upper(), [...t], ({ab: 1})[t], JSON.stringify(t), "xab".includes(t), t instanceof String] ~ [2, 'abc', 'ab', True, 'AB', 'AB', ['a', 'b'], 1, '"ab"', True, True]
js const s = Shown(); [String(s), `${s}`, "" + s, s.toString(), Bun.inspect(s), [s].join()] ~ ['str', 'str', 'str', 'str', 'repr', 'str']
str(J('new class { toString() { return "t" } }')), str(J('new URL("a:b")')), f"{J('/a/g')}", str(J('Symbol("s")')), repr(J('new (class A { x = 1 })')) ~ ('t', 'a:b', '/a/g', 'Symbol(s)', 'A { x: 1 }')
''', tuples=r'''
js const t = py("(1, 2, 3)"); [t.length, t[1], t.map(x => x * 2), Object.isFrozen(t), t.slice(1), t.concat([4]), 2 in t, t + t == t * 2, JSON.stringify(t), t[5]] ~ [3, 2, [2, 4, 6], True, [2, 3], [1, 2, 3, 4], True, True, '[1,2,3]', None]
js py("(1, 2)")[0] = 5 ~ !TypeError: Attempted to assign to readonly property.
js py("(1, 2)").push(5) ~ !TypeError: Attempted to assign to readonly property.
js const [x, y] = Point(1, 2), {x: a} = Point(3, 4); [x, y, a, Point(1, 2)._asdict()] ~ [1, 2, 3, {'x': 1, 'y': 2}]
J('Object.freeze([1])').append(2) ~ !TypeError: Attempting to define numeric property on array with non-writable length property.
''', lists=r'''
a = J('[1, , 3]'); a, len(a), a[1], None in a, sorted(J('[3, 1, 2]')), J('Array(2)') ~ ([1, None, 3], 3, None, True, [1, 2, 3], [None, None])
a = J('[1, 2]'); a.append(1.5); a.append('s'); a += [None]; a.insert(0, 0.0); a ~ [0.0, 1, 2, 1.5, 's', None]
f = J('() => [1, 2]'); f().append(3); f()[0] = 9; f() ~ [1, 2]
a = J('Object.defineProperty([1, 2], 0, {get: () => 5})'); a, type(a), a + [1], a[::-1], a == [5, 2], json.dumps(a), hasattr(a, '__module__') ~ ([5, 2], <class 'list'>, [5, 2, 1], [2, 5], True, '[5, 2]', False)
a = J('(function () { return arguments })(1, 2)'); a, len(a), isinstance(a, list) ~ ([1, 2], 2, True)
a = J('"ab".match(/(?<n>b)/)'); a, a.index, a.groups ~ (['b', 'b'], 1, {'n': 'b'})
[].push ~ !AttributeError: 'list' object has no attribute 'push'
js const a = py("[3, 1, 2]"); [a.pop(), a.sort((x, y) => x - y), a.reverse(), a[-1], a.append] ~ [2, [3, 1], [3, 1], None, None]
a = J('(function () { return arguments.length = -5, arguments })(1)'); len(a), list(a), a[:], sorted(a) ~ (0, [], [], [])
''', dicts=r'''
js const d = py("{'a': 1, 'keys': 2}"); [d.a, d.keys, d.b, "a" in d, "b" in d, Object.keys(d), Object.entries(d), {...d}, JSON.stringify(d), delete d.a, d] ~ [1, 2, None, True, False, ['a', 'keys'], [['a', 1], ['keys', 2]], {'a': 1, 'keys': 2}, '{"a":1,"keys":2}', True, {'keys': 2}]
js const d = py("{1: 'i', (1, 2): 't', None: 'n'}"); [d[1], d[py("(1, 2)")], d[undefined], 1 in d, 2 in d] ~ ['i', 't', 'n', True, False]
js const d = py("{}"); d[1] = 1; d["2"] = 2; d.a = 3; d ~ {1: 1, 2: 2, 'a': 3}
js new Map(py("{1: 2}")) ~ {1: 2}
d = J('({a: 1, b: 2})'); d['a'], d.a, d.get('c'), list(d), len(d), d == {'a': 1, 'b': 2}, {**d}, dict(d), d | {'c': 3}, 'toString' in d ~ (1, 1, None, ['a', 'b'], 2, True, {'a': 1, 'b': 2}, {'a': 1, 'b': 2}, {'a': 1, 'b': 2, 'c': 3}, False)
J('({})')['a'] ~ !KeyError: 'a'
J('({})').a ~ !AttributeError: 'dict' object has no attribute 'a'
d = J('({})'); d[1] = 'i'; d[(1, 2)] = 't'; d['s'] = 's'; d, J('d => d[1]')(d) ~ ({1: 'i', (1, 2): 't', 's': 's'}, 'i')
d = J('({items: 1, get() { return 2 }})'); list(dict.items(d))[0], d['items'], d.get() ~ (('items', 1), 1, 2)
d = J('new Map([[1, 2]])'); d[(1,)] = 3; d[1.0], d[(1,)], d.size, len(d), list(d), d.pop(1), d.setdefault('a', 0), d ~ (2, 3, 2, 2, [1, (1,)], 2, 0, {(1,): 3, 'a': 0})
(lambda **k: k)(**J('({a: 1})')), '{a}'.format_map(J('({a: 1})')), '%(a)s' % J('({a: 1})'), eval('a', {}, J('({a: 1})')), types.SimpleNamespace(**J('new Map([["a", 1]])')) ~ ({'a': 1}, '1', '1', 1, namespace(a=1))
js const m = Edges(); m.kind = 2; m.other = 3; [m.kind, m.other, m.total(), m.then, m.size] ~ [2, 3, 0, None, 0]
js const d = collections.defaultdict(py("list")); d["a"].push(1); [d, "b" in d, collections.Counter("aab")["a"], collections.Counter()["z"]] ~ [defaultdict(<class 'list'>, {'a': [1]}), False, 2, 0]
''', sets=r'''
js const s = py("{1}"); [s.has(1), s.size, s.add(2) === s, s.delete(1), [...s], new Set([2, 3]).difference(s), s.union(new Set([4])), s.has([])] ~ [True, 1, True, True, [2], {3}, {2, 4}, False]
s = J('new Set([1])'); s.add((1,)); 1.0 in s, (1,) in s, s | {2} == {1, 2, (1,)}, s - {1}, s <= {1, (1,)}, frozenset(s) == s, s.pop() ~ (True, True, True, {(1,)}, True, True, 1)
js const a = py("{(1,)}"), b = py("frozenset(zip([1]))"); [a.union(b), b.union([2], [2]).size, b.difference(a), a.symmetricDifference(b), a.isSupersetOf(b), a.union(new Set([{}])).size, a.intersection({size: Infinity, has: () => true, keys() {}}), py("{(1,): 0}.keys()").union(b)] ~ [{(1,)}, 2, frozenset(), set(), True, 2, {(1,)}, {(1,)}]
a = []; s = J('a => new Set([a])')(a); a in s, [] in s, len(s) ~ (True, False, 1)
''', binary=r'''
js const b = py("b'ab'"); [b.length, b[0], new TextDecoder().decode(b), Buffer.from(b).toString(), b.decode(), b.hex(), [...b.subarray(1)], new DataView(b.buffer, b.byteOffset).getUint8(1)] ~ [2, 97, 'ab', 'ab', 'ab', '6162', [98], 98]
b = bytes([1, 2]); J('b => { try { b[0] = 9 } catch {} try { b.fill(9) } catch {} try { new Uint8Array(b.buffer, b.byteOffset)[0] = 9 } catch {} }')(b); b ~ b'\x01\x02'
b = J('new Uint8Array([97, 98])'); bytes(b), b.decode(), b + b'c', b == b'ab', struct.unpack('H', b), re.match(b'a', b)[0], io.BytesIO(b'xy').readinto(b), b ~ (b'ab', 'ab', bytearray(b'abc'), True, (25185,), b'a', 2, bytearray(b'xy'))
m = memoryview(J('new Float32Array([1.5])')); m.format, m.itemsize, m[0], bytes(J('new ArrayBuffer(2)')), memoryview(J('new DataView(new ArrayBuffer(4), 1)')).nbytes ~ ('f', 4, 1.5, b'\x00\x00', 3)
b = bytearray(b'a'); f = J('b => b.length'); f(b); b += b'b' * 99; f(b) ~ 100
b = J('new Uint8Array(2)'); m = memoryview(b); J('b => b.buffer.transfer()')(b); m[0] = 1; m.tolist() ~ [1, 0]
b = J('new Uint8Array(2)'); J('b => b.buffer.transfer()')(b); b, len(b) ~ (bytearray(b''), 0)
js const a = array.array("q", [1]); a[0] = 5; [a, a[0] === 5n] ~ [array('q', [5]), True]
js const a = array.array("d", [1.5]); [a instanceof Float64Array, a[0], a.length, a.append(2), a.length, new Blob([py("memoryview(b'abc')")]).size] ~ [True, 1.5, 1, None, 2, 3]
''', dates=r'''
d = J('new Date(86400000)'); d.timestamp(), d.astimezone(datetime.UTC).isoformat(), (d + datetime.timedelta(1)).timestamp(), d < datetime.datetime.now(datetime.UTC) ~ (86400.0, '1970-01-02T00:00:00+00:00', 172800.0, True)
js const d = py("datetime.datetime(1970, 1, 2, tzinfo=datetime.UTC)"); [d.getTime(), d.toISOString(), JSON.stringify(d), new Date(d).getTime(), d.year, structuredClone(d).getTime()] ~ [86400000, '1970-01-02T00:00:00.000Z', '"1970-01-02T00:00:00+00:00"', 86400000, 1970, 86400000]
d = J('new Date(0)'); d.timestamp(); J('d => d.setTime(1000)')(d); d.timestamp() ~ 1.0
''', instances=r'''
js const p = Plain(); [p.a, p.computed, p.shared, p.nothing, Object.keys(p), "a" in p, "computed" in p, Object.hasOwn(p, "computed"), JSON.stringify(p), {...p}, Object.getPrototypeOf(p) === Plain.prototype, p.constructor === Plain] ~ [1, 3, 0, None, ['a', '_b'], True, True, False, '{"a":1,"_b":2}', {'a': 1, '_b': 2}, True, True]
js const p = Plain(); p.c = 1; delete p.a; p[Symbol.for("s")] = 2; Object.defineProperty(p, "g", {get: () => 5}); [py("vars")(p).c, py("lambda p: (hasattr(p, 'a'), p.g)")(p), p[Symbol.for("s")]] ~ [1, (False, 5), 2]
js Plain().computed = 1 ~ !AttributeError: property 'computed' of 'Plain' object has no setter
p = Plain(); js.Object.freeze(p); p.a = 2; 0 ~ !TypeError: property 'a' is read-only
o = J('new (class { a = 1;get g() { return 2 } #p = 3;p() { return this.#p } })'); o.b = 5; del o.a; vars(o), o.g, o.p(), hasattr(o, 'a'), o['b'], 'p' in dir(o) ~ ({'b': 5}, 2, 3, False, 5, True)
o = J('({from: 1, class: 2})'); o.from_, o.class_, js.Array.from_('ab') ~ (1, 2, ['a', 'b'])
bool(J('[]')), bool(J('({})')), bool(J('new Map')), bool(J('new (class {})')), bool(J('NaN')), bool(J('0n')), bool(J('() => {}')) ~ (False, False, False, True, True, False, True)
js ["[]", "{}", "()", "set()", "b''", "Plain()", "Whole(0)", "decimal.Decimal(0)"].map(x => !!py(x)) ~ [True, True, True, True, True, True, False, False]
C = J('(class {})'); C.a = C.b = Given(); J('C => Object.assign(new C, {b: 1})')(C).__dict__ ~ {'b': 1}
''', copies=r'''
js structuredClone(py("[1, (2,), {'a': {3}}, b'a', Data(1, [])]")) ~ [1, [2], {'a': {3}}, bytearray(b'a'), {'a': 1, 'b': []}]
[pickle.loads(pickle.dumps(J(x))) for x in ('[1]', '({a: 1})', 'new Map([[1, 2]])', 'new Set([1])', 'new Uint8Array(1)', '/a/g', 'Symbol.for("s")', 'Map')] ~ [[1], {'a': 1}, {1: 2}, {1}, bytearray(b'\x00'), /a/g, Symbol(s), <class 'js.Map'>]
o = J('new (class A { a = [1] })'); c = copy.deepcopy(o); type(c) is type(o), c.a, c.a is o.a, copy.copy(o).a is o.a ~ (True, [1], False, True)
json.dumps(J('({a: [1, null, undefined, 1.5], m: new Map([["k", 1n]])})')), marshal.loads(marshal.dumps(J('({a: [1]})'))) ~ ('{"a": [1, null, null, 1.5], "m": {"k": 1}}', {'a': [1]})
js [Bun.deepEquals(py("[1, {'a': (2,)}]"), [1, {a: [2]}]), Bun.deepEquals(Data(1, []), Data(1, [])), Bun.deepEquals(Data(1, []), Data(2, [])), require("util").isDeepStrictEqual(py("{'a': 1}"), {a: 1})] ~ [True, True, False, True]
''', natives=r'''
js [new Headers(py("{'a': 'b'}")).get("a"), new URLSearchParams(py("[('a', 'b')]")).toString(), Object.fromEntries(py("{'a': 1}.items()")), Array.from(py("range(2)")), Math.max(...py("range(3)")), Reflect.apply(Math.max, null, py("collections.deque([1, 2])")), new Uint8Array(py("range(2)")), [0].concat(py("collections.UserList([1])"))] ~ ['b', 'a=b', {'a': 1}, [0, 1], 2, 2, bytearray(b'\x00\x01'), [0, 1]]
js [require("fs").existsSync(pathlib.Path(__file__)), Bun.file(pathlib.Path(__file__)).size > 0, require("fs").globSync("values.*", {cwd: pathlib.Path(__file__).parent})] ~ [True, True, ['values.py']]
h = js.Headers({'a': 'b'}); h['a'], 'a' in h, dict(h), len(js.URLSearchParams('a=1&b=2')), sum(J('new Set([1, 2]).values()')), list(zip(J('"ab"[Symbol.iterator]()'), range(9))) ~ ('b', True, {'a': 'b'}, 2, 3, [('a', 0), ('b', 1)])
''')
