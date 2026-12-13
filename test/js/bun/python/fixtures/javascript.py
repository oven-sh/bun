# CPython runs the second argument of J() in place of the first.
import asyncio, collections, gc, types, typing, warnings, weakref
try:
    import js
except ImportError:
    js = None
J = lambda script, twin=lambda *arguments: None: js.eval(script) if js else twin
proxy = J("a => new Proxy(a, {})", lambda a: a)
derive = J("B => class A extends B {}", lambda B: types.new_class("A", (B,)))
class Mortal:
    deaths = 0
    def __del__(self): Mortal.deaths += 1
def failure(function, *arguments):
    try:
        return function(*arguments)
    except Exception as error:
        return repr(error), repr(error.__context__)

print("optimized code meets lists that JavaScript has seen")
def add(a, b):
    a += b
    return a
def extend(a, b): return a.extend(b)
def append(a, b): return a.append(b)
def store(a, b): a[0] = b
held = []
for function in add, extend, append, store:
    for touch in J("a => {}"), J("a => { a.unshift(1), a.shift() }"), J("a => { a[99999] = 1, a.length = 1 }"):
        function, results = types.FunctionType(function.__code__.replace(), globals()), set()
        for i in range(120):
            a, b = [0], [[Mortal()]]
            i > 100 and touch(a)
            results.add((function(a, b) is a, len(a)))
            held.append(a)
        print(function.__name__, results, Mortal.deaths)

print("values under keys of JavaScript stay alive")
table = {J("eval"): 0}
def new(): return Mortal()
def remember():
    table[J("() => 1", lambda: 1)] = new()
    class Other: pass
for i in range(90): remember()
print(len(table), Mortal.deaths)

print("a list is found late, behind a weak map")
hide = J("(k, v) => new WeakMap([[k, new WeakMap([[k, v]])]])")
maps = [(key := [], value := [[]], hide(key, value)) for _ in range(50)]
gc.collect(), gc.collect()

print("errors")
def raises(error): raise error
def while_handling(function, *arguments):
    try:
        1 / 0
    except ZeroDivisionError:
        function(*arguments)
print(failure(while_handling, J("e => { throw e }", raises), KeyError(1)))
print(failure(while_handling, J("() => { throw new TypeError('a') }", lambda: raises(TypeError("a")))))
print(failure(while_handling, J("f => f()", lambda f: f()), lambda: while_handling(raises, KeyError(2))))
def catches():
    try:
        yield
    except Exception as error:
        yield error
generator = J("(function* () { try { yield } catch (e) { yield e } })", catches)()
with warnings.catch_warnings(record=True, action="always") as caught:
    print(next(generator), failure(generator.throw, 1, 2), repr(generator.throw(KeyError, 3)), len(caught))

print("proxies of lists")
a = [1, 2]
a.extend(proxy(a)); a += proxy(a); proxy(a).extend(a)
print(len(a), next(reversed(proxy(a))), failure(setattr, proxy(a), "x", 1), failure(proxy(a).__setitem__, 99, 0), failure(proxy(a).pop, -1.0))
a = [2, 1, 0j]
print(failure(proxy(a).extend, (1 // x for x in (1, 0))), failure(proxy(a).sort), a)

print("what is due is finalized before JavaScript runs")
class Hash(int):
    def __del__(self): print("finalized")
class Key:
    def __hash__(self): return Hash()
class Old:
    def __hash__(self): return 0
    def __eq__(self, other): print("compared")
ordered = collections.OrderedDict({J("say => new class { __hash__() { return 0 } __eq__() { say('compared') } }", lambda say: Old())(print): 0})
ordered[Key()] = 1

print("classes")
class Meta(type): pass
class Temporary(type):
    def __new__(cls, name, bases, members): return Meta(name, (list,), members)
class Movie(typing.TypedDict): title: str
for base in type.__new__(Temporary, "temporary", (), {}), Movie:
    print(type(derive(base)).__name__, derive(base).__bases__, derive(base)())
for base in frozenset, bytes, tuple, collections.UserList, object:
    print([name for name in "keys values entries length size toString forEach".split() if hasattr(derive(base)(), name)])

print("mappings")
class Plain:
    def __init__(self): self.a = self.b = 1
plain = Plain()
del plain.b
print(J("Object.create", lambda x: x)(plain).a, vars(plain))
new_object, Map = J("() => ({a: 1})", lambda: {"a": 1}), J("Map", dict)
print(Map(new_object()), Map(b=2), failure(J("({})", {}).pop, []))

print("what JavaScript waits for")
class Box: pass
class Future(asyncio.Future):
    def add_done_callback(self, *arguments, **keywords): print("callback"), super().add_done_callback(*arguments, **keywords)
async def wait(awaitable): return await awaitable
async def call(function): return await function()
wait, call, boxes = J("async x => await x", wait), J("async f => await f()", call), weakref.WeakSet()
async def weakly_held():
    boxes.add(box := Box())
    box.future = asyncio.Future()
    return await box.future
async def main():
    tasks = [*map(asyncio.ensure_future, (call(weakly_held), wait(weakly_held()), wait(asyncio.ensure_future(weakly_held())), wait(future := Future())))]
    await asyncio.sleep(0), await asyncio.sleep(0), gc.collect(), future.set_result(0)
    print(len(boxes), all(map(repr, asyncio.all_tasks())), [box.future.set_result(1) for box in boxes], await asyncio.gather(*tasks))
    inner = asyncio.ensure_future(weakly_held())
    asyncio.current_task().cancel()
    try: await wait(inner)
    except asyncio.CancelledError: print(inner.cancelled())
asyncio.run(main())

print("brackets")
class Sink:
    def __setitem__(self, key, value): raise TypeError(key)
    def __class_getitem__(cls, key): return key + 1
print(failure(J("a => { a[0] = 1 }", lambda a: a.__setitem__(0, 1)), Sink()), J("a => a[1]", lambda a: a[1])(Sink))
