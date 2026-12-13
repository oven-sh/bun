"""What handlers of proxies get to see of Python."""
import array, collections, dataclasses, functools, gc, heapq, js, unittest, weakref

J = js.eval
record = J('''(target, log, passesReceiver) => new Proxy(target, {
    get: (t, k, r) => (log.push("get " + String(k)), passesReceiver ? Reflect.get(t, k, r) : t[k]),
    set: (t, k, v, r) => (log.push("set " + k), passesReceiver ? Reflect.set(t, k, v, r) : (t[k] = v, true)),
    deleteProperty: (t, k) => (log.push("delete " + k), delete t[k]),
    ownKeys: t => (log.push("keys"), Reflect.ownKeys(t)),
    apply: (t, self, args) => (log.push("apply"), Reflect.apply(t, self, args)),
    construct: (t, args) => (log.push("construct"), new t(...args))})''')
plain = J('t => new Proxy(t, {})')


class Counter:
    def __init__(self): self.n = 0
    def bump(self, by=1): self.n += by
    twice = functools.partialmethod(bump, 2)
    double = property(lambda self: self.n * 2)
    def __iadd__(self, by): return self.bump(by) or self
class Hooked(Counter):
    def __getattr__(self, name): return self.n * 3
@dataclasses.dataclass(slots=True)
class Slotted:
    n: int = 0
    bump = Counter.bump
class List(list):
    def add(self, item): self.append(item)
class Dict(dict):
    def __setitem__(self, key, value): super().__setitem__(key, value * 2)
class Attributes(dict):
    __getattr__ = dict.get
class Set(set): pass


class Proxies(unittest.TestCase):
    def seen(self, target, statement, passes_receiver=True):
        proxy = record(target, log := [], passes_receiver)
        J(f'P => {{ {statement} }}')(proxy) if statement.endswith(';') else exec(statement, globals(), {'P': proxy})
        return [entry for entry in log if entry != 'get length']

    def test_methods_get_the_proxy(self):
        for make in Counter, Hooked, Slotted:
            for statement in 'P.bump()', 'P.bump();':
                for passes_receiver in True, False:
                    self.assertEqual(self.seen(target := make(), statement, passes_receiver), ['get bump', 'get n', 'set n'])
                    self.assertEqual(target.n, 1)

    def test_descriptors_and_hooks_get_the_receiver(self):
        for end in '', ';':
            self.assertEqual(self.seen(Counter(), 'P.twice()' + end), ['get twice', 'get n', 'set n'])
            self.assertEqual(self.seen(Counter(), 'P.double' + end), ['get double', 'get n'])
            self.assertEqual(self.seen(Counter(), 'P.double' + end, False), ['get double'])
            self.assertEqual(self.seen(Hooked(), 'P.other' + end), ['get other', 'get n'])
            self.assertEqual(self.seen(Counter(), 'P += 1' + end), ['get bump', 'get n', 'set n'])

    def test_bound_by_the_handler(self):
        proxy = J('t => new Proxy(t, {get: (t, k) => t[k].bind(t), set() { throw 1 }})')(target := Counter())
        proxy.bump(by=2)
        self.assertEqual((target.n, proxy.__class__, proxy.bump.__self__ is target), (2, Counter, True))

    def test_instance_dict(self):
        self.assertEqual(self.seen(target := Counter(), 'vars(P)["double"] = 1; del vars(P)["n"]'), ['set double', 'get n', 'delete n'])
        self.assertEqual((vars(target), vars(plain(target))['double']), ({'double': 1}, 1))

    def test_items(self):
        for target in [1], List([1]), J('new (class extends Array {})(1)'):
            self.assertEqual(self.seen(target, 'list.append(P, 2); P[0] = P[1]'), ['set 1', 'set length', 'get 1', 'set 0'])
            self.assertEqual((target, type(plain(target))), ([2, 2], type(target)))
        self.assertEqual(self.seen(List(), 'P.add(1)'), ['get add', 'get append', 'set 0', 'set length'])
        for target in {}, Attributes(), collections.defaultdict(), collections.Counter():
            self.assertEqual(self.seen(target, 'P["a"] = P[1] = 1; dict.pop(P, "a")'), ['set a', 'set 1', 'get a', 'delete a'])
            self.assertEqual(target, {1: 1})
        self.assertEqual((self.seen(target := Dict(), 'P["a"] = 1; P.b = 1'), target, vars(target)), (['set a', 'set b'], {'a': 2}, {'b': 1}))
        for target in set(), Set(), js.Set():
            self.assertEqual((self.seen(target, 'P |= {1}; 1 in P'), target), (['get add', 'get has'], {1}))

    def test_heaps(self):
        for members in {}, {'__init__': None}, {'__getitem__': lambda self, i: list.__getitem__(self, i)}:
            list.__init__(target := list.__new__(type('L', (list,), members)), [1, 2])
            heapq.heappush(plain(target), 0)
            self.assertEqual(target, [0, 2, 1])

    def test_sequences_grow_in_place(self):
        for make in list, List, type('L', (list,), {'__len__': lambda self: list.__len__(self)}), collections.deque, bytearray, functools.partial(array.array, 'b'), J('items => (class extends Array {}).from(items)'):
            for statement in 'a.extend(p)', 'p.extend(a)', 'p.extend(p)', 'a += other', 'p += other', 'a += a + other; a.pop()':
                exec(statement, {'a': (a := make([1])), 'p': plain(a), 'other': plain(make([1]))})
                self.assertEqual(list(a), [1, 1], (make, statement))

    def test_dicts_get_no_attributes(self):
        self.assertEqual(vars(plain(target := {'a': 1})), target)
        self.assertEqual(gc.get_referents(target), [1])

    def test_new_keys_are_never_names(self):
        keys = []
        J('(t, f) => new Proxy(t, {set: (...x) => (Reflect.set(...x), f(), true)})')(target := {}, lambda: keys.extend(target))[1] = 1
        self.assertEqual(keys, [1])

    def test_calls(self):
        for statement in 'P()', 'P.__call__()', 'P.__get__(1)()', 'type("A", (), {"f": P})().f()':
            self.assertIn('apply', self.seen(lambda *arguments: None, statement))
        self.assertEqual(self.seen(Counter, 'P()'), ['construct'])
        self.assertEqual(self.seen(Counter, 'isinstance(Counter(), P); type("A", (P,), {})()'), [])

    def test_answers_of_the_handler(self):
        proxy = J('t => new Proxy(t, {get: (t, k) => k == "n" ? undefined : k, has: (t, k) => k != "n"})')(Counter())
        self.assertEqual((proxy.bump, proxy.other, hasattr(proxy, 'n')), ('bump', 'other', False))

    def test_identity(self):
        target, other = Counter(), J('new (class {})')
        self.assertEqual((plain(target) == target, plain(target) is target, J('(a, b) => a == b')(plain(target), target), plain(other) == other), (True, False, False, False))
        for container in {target}, {target: 1}, [target], js.Set([target]), js.Map([[target, 1]]), weakref.WeakSet([target]), js.Set([plain(target)]):
            self.assertTrue(plain(target) in container and target in container)

    def test_weak_references_last_as_long_as_the_target(self):
        targets = [Counter() for _ in range(50)]
        references = [weakref.ref(plain(target)) for target in targets]
        gc.collect()
        self.assertTrue(all(reference() == target and reference() is not target for reference, target in zip(references, targets)))
        targets.clear(), gc.collect()
        self.assertLess(sum(reference() is not None for reference in references), 10)

    def test_revoked(self):
        for target in Counter(), Hooked(), List([1]), Set(), collections.deque(), collections.OrderedDict(), ValueError(), js.Error():
            revocable = js.Proxy.revocable(target, {})
            revocable.revoke()
            for statement in 'P.pop', 'P.length = 1', 'vars(P)["a"] = 1', 'type(P).clear(P)', 'P.args = ()':
                self.assertRaises((TypeError, AttributeError), exec, statement, {'P': revocable.proxy})

    def test_thrown(self):
        proxy = plain(error := StopIteration(5))
        with self.assertRaises(StopIteration) as caught:
            J('e => { throw e }')(proxy)
        self.assertIs(caught.exception, error)
        self.assertIs(J('f => { try { f() } catch (e) { return e } }')(lambda: J('e => { throw e }')(proxy)), proxy)
        self.assertRaisesRegex(TypeError, '^a$', J('e => { throw e }'), plain(js.TypeError('a')))

    def test_bound_methods_of_javascript_stay_bound(self):
        method = J('({x: 1, m() { return this.x }})').m
        self.assertEqual([J('f => f.' + use)(method) for use in ('call({})', 'apply({})', 'bind({})()')] + [method.call({'x': 2})], [1, 1, 1, 2])

    def test_optimized_handler_misses_a_key(self):
        make = J('t => new Proxy(t, {get: t => t.x})')
        for i in range(300):
            self.assertEqual(make({'x': 1} if i % 50 else {}).__reduce_ex__(2)[1], (dict,))


unittest.main()
