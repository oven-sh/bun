# J[n](a, b, c) does something in JavaScript, and the same in Python where there is no JavaScript. It returns `a` if the arguments do not fit.
# K(a, n, period) is `a` or a copy, now and then after one of those that fit and have no effect. M() gives what stands in for `a`, V() a proxy.
import builtins, itertools, operator, sys, target, types
from target import D, P, HEAP, IMMUTABLE, dict_of, flags_of, note

globals().update({name: value for name, value in vars(builtins).items() if name[0] != '_'})
try:
    import js
except ImportError:
    js = None
kept = [masks := [], proxied := []]
D.__del__ = lambda self: note('-')
mro_of = lambda kind: [base for base in target.mro_of(kind) or () if not js or base is not js.Object]
is_function = lambda x: type(x) is types.FunctionType and 'twins' not in x.__code__.co_filename
is_generator = lambda x: type(x) is types.GeneratorType and 'twins' not in x.gi_code.co_filename
is_object = lambda x: type(x) not in (int, float, str, bool, type(None))
overloads = lambda x, name: is_object(x) and type(x) not in (list, dict) and defines(type(x), name) and all(x is not mask for mask in masks + proxied * ('item' in name))
is_short = lambda x, *kinds: type(x) in kinds and len(x) < 200
is_index = lambda x, end: type(x) is int and 0 <= x < end
is_class = lambda x: type(x) is type and flags_of(x) & (HEAP | IMMUTABLE) == HEAP
defines = lambda kind, *names: any(name in dict_of(base) for base in mro_of(kind)[:-1] for name in names)
is_simple = lambda x: is_class(type(x)) and all(map(is_class, mro_of(type(x))[:-1])) and not defines(type(x), '__getitem__', 'keys', '__iter__', '__len__', '__contains__')
is_name = lambda x: type(x) is str and x.isidentifier() and x[0] != '_' != x[-1] and x not in dict_of(dict) and x not in 'constructor toString valueOf then toJSON next length name prototype'.split()
is_narrow = lambda x: is_short(x, str) and all(c < '\ud800' for c in x)
takes = lambda f, n: is_function(f) and f.__code__.co_argcount == n and not f.__code__.co_kwonlyargcount and not f.__code__.co_flags & 0x8c
spread = lambda f: lambda *x: f(*x)


def has_room():
    return not sys._getframemodulename(150) or note('incomparable')


def throw(error):
    raise error


def caught(function, otherwise=lambda error: error):
    try:
        return function()
    except BaseException as error:
        result = error
    return otherwise(result)


def step(function, *arguments):
    try:
        return [False, function(*arguments)]
    except StopIteration as stop:
        return [True, stop.value]


def some(iterator):
    result = list(itertools.islice(iterator, 9))
    len(result) == 9 and type(iterator) is types.GeneratorType and iterator.close()
    return result


def delegate(iterator):
    for item in iterator:
        yield item


def operate(function, *operands):
    try:
        return function(*operands)
    except (TypeError, LookupError):
        note('incomparable')


def forward(function):
    def forwarder(*arguments, **keywords):
        (keywords and function.__name__ == '__init__' or not arguments and '.' in function.__qualname__) and note('incomparable')
        try:
            return function(*arguments, **keywords)
        except TypeError as error:
            error.__traceback__.tb_next or note('incomparable')  # JavaScript adds and drops arguments.
            raise
    return forwarder


def methods(kind):
    return [(name, value) for name, value in dict_of(kind).items() if is_function(value) and is_name(name.strip('_')) and name != '__del__']


def remember(mask):
    masks.append(mask)
    return mask


def both(proxy, target):
    proxied.extend((proxy, target))
    return proxy


def identical(a, b, original=target.IS):
    any(x is a or x is b for x in masks + proxied) and note('incomparable')
    return original(a, b)


def settle(kind):
    kind.__module__ = 'twins'
    if not defines(kind, '__repr__'):
        kind.__repr__ = lambda self: 'A'
    return kind


def new_class(members):
    return settle(type('A', (), dict(__init__=lambda *arguments, **keywords: None) | members))


def show(x, depth, original=target.show):
    kind = type(x).__name__
    if kind in ('function', 'method', 'generator', 'Function', 'Generator', 'builtin_function_or_method', 'method-wrapper') or kind.endswith(('iterator', 'reversed')):
        return 'function' if callable(x) else 'iterator'
    return original(x, 0) if issubclass(type(x), type) else original(x, depth)


target.show, show.world, show.deeply, target.HELPERS['IS'] = show, target.show.world, False, identical
Map = js.Map if js else type('Map', (dict,), dict(__module__='js', **{name: lambda *x, method=getattr(dict, name): Map(y) if type(y := method(*x)) is dict else y for name in ('copy', '__or__')}))
helpers = types.SimpleNamespace(update=lambda a, b: dict.update(a, b), methods=methods, Map=lambda a: Map(a), settle=settle)
# What is without effect: condition # statements, separated by |
TOUCHES = r'''True # | kept.push(a), kept.length > 9 && kept.shift() | new Map([[a, a]]) | new Set([a]) | kept.push(0) < 3 && Bun.gc(true) | kept.push(0) < 9 && Bun.gc(false) | [a, a] | ({a}) | a === a | typeof a
    | Object.defineProperty(Array.prototype, 99999, {set() {}, configurable: true}), delete Array.prototype[99999], Array.prototype.length = 0 | Object.prototype.z$ = 1, delete Object.prototype.z$
    | b = Array.prototype, c = b[Symbol.iterator], b[Symbol.iterator] = 0, b[Symbol.iterator] = c | b = Array.prototype, b.constructor = 0, b.constructor = Array
is_object(a) # Object.create(a) | new Proxy(a, {}) | new WeakMap([[a, a]]) | for (; a !== null; a = Object.getPrototypeOf(a)); | Reflect.defineProperty(a, Symbol(), {value: a, configurable: true}) | new (class extends (function () { return a }) { #p = a })
    | Object.setPrototypeOf({}, a) | Object.setPrototypeOf([1], a) | Object.isExtensible(a) | Array.isArray(a) | a instanceof Object | new FinalizationRegistry(() => {}).register(a, 1) | Object.create(Object.getPrototypeOf(a))
is_short(a, list) # a.unshift(0), a.shift() | a.push(0), a.pop() | a.length += 3, a.length -= 3 | b = a.length, a[99999] = 1, a.length = b | a.reverse().reverse() | a.splice(0, 0) | a.splice(0, 9, ...a.slice(0, 9)) | a.x = 1, delete a.x | a.x$ = a | a.copyWithin(0, 0)
    | Object.setPrototypeOf(a, null), Object.setPrototypeOf(a, Array.prototype) | b = [...a], a.length = 0, a.push(...b) | for (b in a) c = a[b], delete a[b], a[b] = c | for (b in a) Object.defineProperty(a, b, {value: a[b]}) | a.push(...Array(99)), a.length -= 99
    | for (b in a) c = a[b], Object.defineProperty(a, b, {get() {}}), Object.defineProperty(a, b, {value: c, writable: true}) | for (let i = 0; i < 99; i++) a[i % a.length] | for (b = 0; b < a.length; b++) if (a[b] === undefined) delete a[b]
is_short(a, list, tuple, dict, bytes, bytearray, set, frozenset) or type(a) in (P, D) # Reflect.ownKeys(a) | Object.entries(a) | ({...a}) | for (b in a); | Object.getOwnPropertyDescriptors(a) | Object.isFrozen(a) | a.constructor | a.length | for (let i = 0; i < 99; i++) a.a
is_short(a, tuple, frozenset) # Object.freeze(a) | Object.seal(a) | Object.preventExtensions(a)
is_short(a, bytes, bytearray) # a.buffer | a.subarray(1) | new DataView(a.buffer) | Buffer.from(a.buffer) | new Uint8Array(a) | kept.push(a.subarray())
is_class(a) # a.prototype | Reflect.ownKeys(a.prototype) | Object.getOwnPropertyDescriptors(a.prototype) | Object.create(a.prototype) | a.prototype.z$ = 1, delete a.prototype.z$ | a.z$ = 1, delete a.z$ | ({}) instanceof a
is_class(a) and not defines(a, '__init_subclass__') # kept.push(class extends a {}) | kept.push(class extends a { a() {} static b = 1 })
is_function(a) # a.length | a.name | a.bind(a) | Function.prototype.toString.call(a) | a.prototype | Reflect.ownKeys(a)'''
# kinds # condition # Python ~ JavaScript, separated by |
COPIES = r'''list # is_short(a, list) # a[:] ~ [...a] | a[:] ~ a.slice() | a[:] ~ Array.from(a) | a[:] ~ a.map(x => x) | a[:] ~ [].concat(a) | a[:] ~ ((...x) => x)(...a) | a[:] ~ Array.of(...a) | a[:] ~ a.toReversed().reverse() | a[:] ~ Object.assign(Array(a.length), a)
    | a[:] ~ a.toSpliced(0, 0) | a[:] ~ a.values().toArray() | a[:] ~ { for (c of (b = [], a)) b.push(c); return b }
dict # is_short(a, dict) and all(map(is_name, a)) # a.copy() ~ ({...a}) | a.copy() ~ Object.fromEntries(Object.entries(a)) | a.copy() ~ Object.assign({}, a) | a.copy() ~ Object.assign(Object.create(null), a)
str # is_short(a, str) # a ~ a.slice(0, 1) + a.slice(1) | a ~ `${a}` | a ~ ("ሴ" + a).slice(1) | a ~ a.split("").join("") | a ~ Object.keys({[a]: 1})[0] | a ~ (a + "x".repeat(99)).substring(0, a.length)
int # type(a) is int # a ~ BigInt(a) | a ~ BigInt(a) * 3n / 3n
int # type(a) is int and abs(a) < 1 << 51 # a ~ Number(a) * .5 * 2 | a ~ new Float64Array([Number(a)])[0] | a ~ Number(String(a)) | a ~ [a, .5][0]
float # type(a) is float # a ~ [a][0] | a ~ [.5, a].pop() | a ~ ({a}).a | a ~ { b = [.5]; b[0] = a; return b[0] }
none # a is None # None ~ null
iterator # defines(type(a), '__next__') and defines(type(a), '__iter__') and not defines(type(a), '__await__') # delegate(a) ~ (function* () { for (const x of a) yield x })()'''
MASKS = r'''list # is_short(a, list, dict) # a ~ new Proxy(a, {})
dict # is_short(a, dict) # a.copy() ~ (py.update(b = {}, a), b) | a.copy() ~ (py.update(b = Object.create(null), a), b) | Map(a) ~ py.Map(a)
writable # is_short(a, bytearray) # a.copy() ~ (b = new Uint8Array(new ArrayBuffer(a.length, {maxByteLength: 1 << 20})), b.set(a), b)
function # is_function(a) and not a.__code__.co_flags & 0x80 # forward(a) ~ (...x) => a(...x) | forward(a) ~ function (...x) { return a(...x) }
type # issubclass(type(a), type) and flags_of(a) & 1 << 10 and all(a is not x for x in proxied) # settle(operate(types.new_class, 'A', (a,))) ~ py.settle(class A extends a {}) | settle(operate(types.new_class, 'A', (a,), {}, lambda members: members.update(m=lambda s, /, *x: s))) ~ py.settle(class A extends a { m() { return this } })
pyclass # is_class(a) and len(mro_of(a)) == 2 and a.__name__ != 'A' and not any(f.__code__.co_flags & 0x80 for _, f in methods(a)) # new_class({k: forward(f) for k, f in methods(a)})
    ~ { b = null; class A { constructor(...x) { b?.(this, ...x) } } for (const [k, f] of py.methods(a)) k == "__init__" ? b = f : A.prototype[k] = function (...x) { return f(this, ...x) }; return py.settle(A) }
generator # is_generator(a) # (lambda: (yield from a))() ~ (function* () { return yield* a })()'''
ACTIONS = r'''any any any # True # new_class({}) ~ py.settle(class A {}) | new_class(dict(a=1)) ~ py.settle(class A { static a = 1 }) | TypeError('a') ~ new TypeError("a") | [a, b, c] ~ [a, b, c] | [] ~ [] | [1, 2, 3] ~ [1, 2, 3] | [1.5, 2.5] ~ [1.5, 2.5] | ['a', 'b'] ~ ["a", "b"] | [a] * 3 ~ Array(3).fill(a) | [None] * 3 ~ Array(3) | [a, None, b] ~ [a, , b] | dict(a=a, b=b) ~ ({a, b}) | {} ~ ({})
    | [[1], {'a': [1.5]}] ~ JSON.parse('[[1], {"a": [1.5]}]') | ['a', 'b'] ~ "a b".split(" ")
list any any # is_short(a, list) # a.append(b) ~ void a.push(b) | a.extend((b, c)) ~ void a.push(b, c) | a.pop() if a else None ~ a.pop() | a.pop(0) if a else None ~ a.shift() | a.insert(0, b) ~ void a.unshift(b) | a.reverse() ~ void a.reverse() | a.clear() ~ { a.length = 0 }
    | a.extend((None, None)) ~ { a.length += 2 } | a.__setitem__(slice(None), [b] * len(a)) ~ void a.fill(b) | a.append(b) ~ { a[a.length] = b } | a.extend((None, b)) ~ { a[a.length + 1] = b } | len(a) ~ a.length | [b, *a, c] ~ [b, ...a, c]
list small any # is_short(a, list) and is_index(b, len(a)) # a.__setitem__(b, c) ~ { a[b] = c } | [a.pop(b)] ~ a.splice(b, 1) | a.insert(b, c) ~ void a.splice(b, 0, c) | a.__delitem__(slice(b, None)) ~ { a.length = b } | a.__setitem__(b, None) ~ { delete a[b] }
    | a[b:] ~ a.slice(b) | [*a[:b], c, *a[b + 1:]] ~ a.with(b, c)
sequence small any # is_short(a, list, tuple, bytes, bytearray) and is_index(b, len(a)) # a[b] ~ a[b] | a[b] ~ a.at(b) | a[b] ~ Reflect.get(a, b) | list(a) ~ [...a] | len(a) ~ a.length
list list any # is_short(a, list) and is_short(b, list, tuple) # [*a, *b] ~ a.concat(b) | a.extend(b) ~ void a.push(...b) | [*a, *b] ~ [a, b].flatMap(x => [...x])
writable small small # is_short(a, bytearray) and is_index(b, len(a)) and is_index(c, 256) # a.__setitem__(b, c) ~ { a[b] = c } | a.__setitem__(slice(None), [c] * len(a)) ~ void a.fill(c) | a.reverse() ~ void Uint8Array.prototype.reverse.call(a)
    | a.__setitem__(b, c) ~ new DataView(a.buffer, a.byteOffset).setUint8(b, c)
dict name any # is_short(a, dict) and is_name(b) # a.get(b) ~ a[b] | a.__setitem__(b, c) ~ { a[b] = c } | a.pop(b, 0) and None or None ~ { delete a[b] } | b in a ~ b in a | b in a ~ Object.hasOwn(a, b) | a.__setitem__(b, c) ~ void Reflect.set(a, b, c)
    | a.get('a') ~ a.a | a.update(a=c) ~ { a.a = c } | a.update(a=b, b=c) ~ void Object.assign(a, {a: b, b: c}) | a.__setitem__(b, c) ~ void Object.defineProperty(a, b, {value: c, writable: true, enumerable: true, configurable: true})
dict any any # is_short(a, dict) and all(map(is_name, a)) # list(a) ~ Object.keys(a) | list(a.values()) ~ Object.values(a) | list(map(list, a.items())) ~ Object.entries(a) | a.clear() ~ { for (b in a) delete a[b] } | a.update(a.fromkeys(a, b)) ~ { for (c in a) a[c] = b }
set hashable any # is_short(a, set) # a.add(b) ~ void a.add(b) | len(a) ~ a.size | list(a) ~ [...a] | a.clear() ~ a.clear() | operate(operator.contains, a, b) ~ a.has(b) | operate(a.discard, b) ~ void a.delete(b)
str str small # is_narrow(a) and is_narrow(b) and is_index(c, 9) # a + b ~ a + b | a[c:] ~ a.slice(c) | list(a) ~ [...a] | a * c ~ a.repeat(c) | a == b ~ a === b | a < b ~ a < b | a + b + a ~ `${a}${b}${a}` | b.join([a, a]) ~ [a, a].join(b)
small small any # is_index(a, 1 << 25) and is_index(b, 1 << 25) # a + b ~ a + b | a * b ~ a * b | a - b ~ a - b | a & b ~ a & b | a + .5 ~ a + .5 | a ** 5 ~ BigInt(a) ** 5n
instance name any # is_simple(a) and is_name(b) # getattr(a, b, None) ~ a[b] | getattr(a, 'a', None) ~ a.a | getattr(a, b, None) ~ Reflect.get(a, b) | caught(lambda: setattr(a, b, c), type) and None ~ { try { a[b] = c } catch {} }
    | caught(lambda: setattr(a, 'a', c), type) and None ~ { try { a.a = c } catch {} } | caught(lambda: setattr(a, 'b', c), type) and None ~ { try { a.b = c } catch {} } | [getattr(a, 'a', None) for _ in range(30)][0] ~ Array.from({length: 30}, () => a.a)[0]
instance name any # type(a) in (P, D) and is_name(b) and type(a.__dict__) is dict and not defines(type(a), b, '__delattr__', '__delitem__') # a.__dict__.pop(b, 0) and None or None ~ { delete a[b] }
any type any # is_class(b) and not defines(type(a), '__class__', '__getattr__', '__getattribute__') # isinstance(a, b) ~ a instanceof b
pyclass name any # is_class(a) and is_name(b) and not defines(type(c), '__get__', '__set__', '__delete__', '__set_name__', '__call__') # setattr(a, b, c) ~ { a[b] = c } | setattr(a, b, c) ~ { a.prototype[b] = c }
function any any # takes(a, 0) # a() ~ a() | caught(a) ~ { try { return a() } catch (e) { return e } } | [a() for _ in range(30)] ~ Array.from({length: 30}, () => a())
function any any # takes(a, 1) # a(b) ~ a(b) | a(b) ~ a.call(c, b) | a(b) ~ [b].map(a)[0] | a(b) ~ a.bind(c, b)() | [a(b), a(c)] ~ [b, c].map(x => a(x)) | a(b) ~ new Proxy(a, {})(b)
function any any # takes(a, 2) # a(b, c) ~ a(b, c) | a(b, c) ~ a(...[b, c]) | a(b, c) ~ Reflect.apply(a, b, [b, c]) | a(b, c) ~ [b, c].reduce(a)
callable any any # callable(a) and (a := spread(a)) # a() ~ a() | a(b) ~ a(b) | a(b, c) ~ a(b, c) | caught(lambda: a(b)) ~ { try { return a(b) } catch (e) { return e } } | a(b) ~ { try { return a(b) } finally { c = 0 } } | a(b) ~ { try { return a(b) } catch (e) { throw e } }
    | caught(lambda: a(b), a) ~ { try { return a(b) } catch (e) { return a(e) } } | a(a(b)) ~ a(a(b))
pyclass any any # is_class(a) and all(map(is_class, mro_of(a)[:-1])) and not defines(a, '__new__') and takes(a.__init__, 2) # a(b) ~ new a(b) | a(b) ~ a(b) | a(b) ~ Reflect.construct(a, [b])
error any any # issubclass(type(a), BaseException) # throw(a) ~ { throw a } | a ~ { try { throw a } catch (e) { return e } }
iterable any any # defines(type(a), '__iter__', '__getitem__') and defines(type(a := iter(a)), '__iter__') # some(a) ~ { for (c of (b = [], a)) if (b.push(c) == 9) break; return b }
generator any any # is_generator(a) # step(next, a) ~ (c = a.next(), [c.done, c.value]) | a.close() and None or None ~ void a.return()
generator any any # is_generator(a) and a.gi_suspended # step(a.send, b) ~ (c = a.next(b), [c.done, c.value])
instance any any # is_object(a) and defines(type(a), '__bool__') # bool(a) ~ !!a | bool(a) ~ a ? true : false | not a ~ !a | a and b ~ a && b | bool(a) ~ Boolean(a)'''
for names, symbols in ('add sub mul truediv mod pow lshift rshift and xor lt le gt ge', '+ - * / % ** << >> & ^ < <= > >='), ('iadd isub imul iand ixor', '+= -= *= &= ^='), ('eq ne', '== !='), ('neg invert pos', '- ~ +'):
    for name, symbol in zip(names.split(), symbols.split()):
        ACTIONS += f"\nmutable any any # {'is_object(b) and' * (names[0] == 'e')} overloads(a, '__{name}__') # "
        ACTIONS += f'operate(operator.__{name}__, a) ~ {symbol}a' if names[0] == 'n' else f'operate(operator.__{name}__, a, b) ~ a {symbol} b'
ACTIONS += '''
subscriptable any any # type(b) is not float and overloads(a, '__getitem__') # operate(operator.getitem, a, b) ~ a[b]
assignable any any # type(b) is not float and overloads(a, '__setitem__') # operate(operator.setitem, a, b, c) ~ { a[b] = c }
assignable any any # type(b) is not float and overloads(a, '__delitem__') # operate(operator.delitem, a, b) ~ { delete a[b] }'''

HANDLERS = '{} | {get: Reflect.get, set: Reflect.set, has: Reflect.has, ownKeys: Reflect.ownKeys} | {get: (t, k) => t[k], set: (t, k, v) => (t[k] = v, true), deleteProperty: (t, k) => delete t[k]} | {get: (t, k, v) => typeof (v = t[k]) == "function" && !Object.hasOwn(t, k) ? v.bind(t) : v}'
PROXIES = '\n'.join(head + ' | '.join(f'a ~ new Proxy(a, {handler})' for handler in handlers.split(' | ')) for head, handlers in (
    ('mutable # is_class(a) or is_function(a) or type(a) is set or (is_class(type(a)) and all(is_class(base) or base in (list, dict, set, str, object) for base in mro_of(type(a)))) # ', HANDLERS),
    ("any # is_object(a) and not note('incomparable') # ", HANDLERS + ' | Reflect | new Proxy({}, {get() { throw 1 }}) | {get: () => a, apply: () => a, getPrototypeOf: () => null} | {get: (t, k) => (Bun.gc(true), t[k])}')))


def rows(table):
    return [(*head, entry.strip()) for *head, entries in (line.split(' # ') for line in table.replace('\n    ', ' ').split('\n')) for entry in (' ' + entries).split(' | ')]


def twin(kinds, condition, python, script):
    if 'small' in kinds:
        script = f'((a, b, c) => {script})({", ".join(f"Number({name})" if kind == "small" else name for name, kind in zip("abc", kinds.split()))})'
    kept.append([])
    function = js.eval(f'"use strict"; (kept, py) => (a, b, c) => {script}')(kept[-1], helpers) if js else eval(compile('lambda a, b, c: ' + python, 'twins', 'eval'))
    finish = 'itertools.chain' if python.startswith('delegate') else 'remember' * (f'{kinds} # {condition} #' in MASKS) + '(lambda proxy: both(proxy, a))' * (f'{kinds} # {condition} #' in PROXIES)
    return eval(compile(f'lambda function: lambda a=None, b=None, c=None: {finish}(function(a, b, c)) if has_room() and ({condition}) else a', 'twins', 'eval'))(function)


TABLE = [('any', condition, 'a', f'{{ const result = a; {script}; return result }}') for condition, script in rows(TOUCHES)]
TABLE += [(kinds, condition, *entry.split(' ~ ')) for kinds, condition, entry in rows(COPIES)]
HARMLESS = len(TABLE)
TABLE += [(kinds, condition, *entry.split(' ~ ')) for kinds, condition, entry in rows(MASKS) + rows(ACTIONS) + rows(PROXIES)]
builtins.J = J = tuple(twin(*row) for row in TABLE)


def chooser(numbers, count=itertools.count(1)):
    def choose(a, n=0, period=1, *only):
        if next(count) % period or not has_room() or not (groups := [group for fits, group in [choose.groups[i] for i in only] or choose.groups if fits(a)]):
            return a
        return (group := groups[n % len(groups)])[n // len(groups) % len(group)](a)
    choose.groups = [(eval('lambda a: ' + condition), [J[i] for i in group]) for condition, group in itertools.groupby(numbers, lambda i: TABLE[i][1])]
    return choose


builtins.K, builtins.M = chooser(range(HARMLESS)), chooser(range(HARMLESS, HARMLESS + len(rows(MASKS))))
builtins.V = lambda a, n=0, period=1, choose=chooser(range(len(J) - len(rows(PROXIES)), len(J))): choose(a, n, period, n % 5 // 4)
