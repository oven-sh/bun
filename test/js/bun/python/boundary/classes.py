"""Classes of JavaScript below classes of Python."""
import abc, collections.abc, ctypes, dataclasses, functools, inspect, js, types, typing, unittest
from builtins import bytearray, classmethod, dict, int, list, object, str, tuple, type
from enum import Enum, IntEnum, auto
from js import bases, kw
from table import J, check

T = typing.TypeVar('T')
def py(text, x=None): return eval(text)
def kinds(names): return {name: next(kind.__name__ for kind in (types.FunctionType, staticmethod, classmethod, property, object) if isinstance(value, kind)) for name, value in names.items() if name[0] != '_'}
class Where:
    def __get__(self, instance, owner): return 'class' if instance is None else 'instance'
class Column:
    def __get__(self, instance, owner): return self if instance is None else 'value'
    def __set__(self, instance, value): pass
    def __eq__(self, other): return f'= {other}'
class Failing:
    def __get__(self, instance, owner): raise ValueError
class Named:
    def __set_name__(self, owner, name): self.name = name
class Editing(type):
    def __new__(meta, name, bases, names):
        names.update(seen=kinds(names), own=names['__qualname__'])
        names.pop('gone', None)
        if method := names.get('wrapped'):
            names['wrapped'] = lambda self: method(self) + 10
        return super().__new__(meta, name, bases, names)
class Edited(metaclass=Editing): pass
class Logging(type):
    def __setattr__(cls, name, value): cls.log.append(name), super().__setattr__(name, value)
    def __delattr__(cls, name): cls.log.append('-' + name), super().__delattr__(name)
    double = property(lambda cls: 1, lambda cls, value: cls.log.append(value * 2))
class Logged(metaclass=Logging): pass
class Base:
    shared, kind, made = 1, int, []
    def __init_subclass__(cls): Base.made.append(sorted(kinds(vars(cls))))
    def method(self): return 'method'
    @classmethod
    def make(cls): return 'base'
class Root:
    shared = 'Root'
    def __init__(self, *args): self.log = ['Root', *args]
    def method(self): return ['Root']
    def __iter__(self): yield 'Root'
    @classmethod
    def make(cls): return [cls.__name__]
    @property
    def value(self): return self.log
    @value.setter
    def value(self, value): self.log = value
class Other(Root):
    shared = 'Other'
    def __init__(self, *args): super().__init__(*args); self.log.append('Other')
    def method(self): return ['Other', *super().method()]
    def __iter__(self): yield 'Other'; yield from super().__iter__()
    @classmethod
    def make(cls): return ['Other', *super().make()]
    value = Root.value.setter(lambda self, value: Root.value.fset(self, value + 1))
class Keyed:
    def __init_subclass__(cls, key): cls.key = key
def join(*bases): return type('X', bases, {})
def names(classes): return ' '.join(cls.__name__ for cls in classes)

check(definitions=r'''
js class A extends Edited { wrapped() { return 1 } get g() {} static s() {} static c() { return this } static gone = 1;static own = 2 }; class B extends A {}; [A.seen, new A().wrapped(), A.gone, A.own, B.own] ~ [{'wrapped': 'function', 'g': 'property', 's': 'staticmethod', 'c': 'classmethod', 'gone': 'object', 'own': 'object'}, 11, None, 'A', 'B']
js class A extends Base { m() {} static s = 1 }; Base.made.at(-1) ~ ['m', 's']
js Base.made.length = 0; try { (class extends Base { static s = nothing }) } catch {}; py("x.made", Base) ~ []
js const g = function* () { return class extends Base { static [yield] = 1 } }(); Base.made.length = 0; g.next(); const early = py("len(x.made)", Base); g.next("late"); [early, Base.made] ~ [0, [['late']]]
js class P { __set_name__(owner, name) { this.name = name } }; class A extends object { static a = Named();static p = new P() }; [A.a.name, A.p.name] ~ ['a', 'p']
js class E extends IntEnum { static __new__(cls, v) { const o = int.__new__(cls, v + 1); o._value_ = v + 1; return o } }; class F extends E { static a = 1;static real = 2 }; [list(F), new F(2), F.real] ~ [[<F.a: 2>, <F.real: 3>], <F.a: 2>, <F.real: 3>]
js class A extends typing.Generic[T] {}; class B extends A[T] {}; class C extends B[int] {}; class L extends typing.List[T] {}; [B.__parameters__, C.__orig_bases__, new C() instanceof A, L[int], new L([1]), names(L.__bases__)] ~ [(~T,), (js.B[int],), True, js.L[int], [1], 'list Generic']
js class D extends typing.TypedDict { static __annotations__ = {a: int} }; class N extends typing.NamedTuple { static __annotations__ = {a: int} }; [new D(kw({a: 1})), D.__required_keys__, new N(1), new N(1).a] ~ [{'a': 1}, frozenset({'a'}), N(a=1), 1]
js class S extends ctypes.Structure { static _fields_ = [tuple(["a", ctypes.c_short])] }; class U extends S {}; U._fields_ = [tuple(["name", ctypes.c_short])]; const u = new U(1, 2); u.name++; [ctypes.sizeof(U), u.a, u.name, U.name.offset] ~ [4, 1, 3, 2]
js const A = dataclasses.dataclass(kw({slots: true}))(class A extends object { static __annotations__ = {a: int};static a = 1;get g() { return this.a } m() { return this.g } }); [new A(), new A(2).g, new A(3).m()] ~ [A(a=1), 2, 3]
js class A extends Root { field = this.log.push("field");__init__(a) { super.__init__(a + 1) } }; class B extends A { __init__(a) { super.__init__(a * 2) } }; [new A(1).log, new B(2).log, join(A)(3).log] ~ [['Root', 2, 'field'], ['Root', 5, 'field'], ['Root', 4, 'field']]
js class M extends type { mix() { return this.name } get p() { return 1 } *[Symbol.iterator]() { yield 2 } }; class A extends bases(kw({metaclass: M})) {}; [A, join(A)].map(C => [C.mix(), C.p, [...C], C instanceof M, new C().mix]) ~ [['A', 1, [2], True, None], ['X', 1, [2], True, None]]
js class A extends abc.ABC {}; A.register(int); [1 instanceof A, "" instanceof A, new A() instanceof A] ~ [True, False, True]
''', orders=r'''
js [Root, object].map(B => { const X = join(class extends B { method() { return ["M", ...super.method()] } static make() { return ["M", ...super.make()] } *[Symbol.iterator]() { yield* super[Symbol.iterator]() } own() { return (() => super.shared)() } set value(v) { super.value = v } get value() { return super.value } }, Other), x = new X();return x.value = 1, [...x.method(), ...X.make(), ...x, x.own(), x.value].join() }) ~ ['M,Other,Root,M,Other,X,Other,Root,Other,2', 'M,Other,Root,M,Other,X,Other,Root,Other,2']
js class A extends Root { constructor(a) { super(a + 1).log.push("A") } }; class B extends Root { #p = 1;constructor(a) { super(a * 2).log.push("B" + this.#p) } }; class K extends bases(A, Other, B) {}; [new A(1).log, join(A, B)(1).log, new K(1).log, new (class extends bases(A, B) {})(1).log] ~ [['Root', 2, 'A'], ['Root', 4, 'B1', 'A'], ['Root', 4, 'B1', 'Other', 'A'], ['Root', 4, 'B1', 'A']]
js class A extends Root {}; class B extends Root { static shared = "B";static s() { return 1 } m() { return 2 } }; class K extends bases(A, B, Keyed, kw({key: 3})) {}; [names(K.__mro__), names(K.__bases__), K.shared, new K().shared, K.s(), K.prototype.m(), K.key, names(Root.__subclasses__().slice(-2))] ~ ['K A B Root Keyed object', 'A B Keyed', 'B', 'B', 1, 2, 3, 'A B']
js class A {}; class B { [Symbol.species]() {} }; [join(A, B), class extends bases(A, B) {}].map(C => [new C() instanceof B, C.prototype instanceof B, B.prototype.isPrototypeOf(new C()), B.isPrototypeOf(C), typeof new C()[Symbol.species], new A() instanceof B]) ~ [[True, True, True, True, 'function', False], [True, True, True, True, 'function', False]]
js [class { m() { return 1 } }, class extends object { m() { return 1 } }].flatMap(M => [join(M, list)([2]), join(collections.UserList, M)([2]), new (class extends bases(M, Array) {})(1).fill(2)]).every(x => x.m() && Array.isArray(x) && x.map(n => n + 1)[0] == 3) ~ True
js class A extends Root { method() { return super.method() } }; const before = new A().method(); A.__bases__ = tuple([Base, Other]); const between = [new A().method(), A.make(), new A().log]; A.__bases__ = tuple([Other]); [before, between, new A().method(), Object.getPrototypeOf(A) === Other] ~ [['Root'], ['method', 'base', ['Root', 'Other']], ['Other', 'Root'], True]
js class A extends Root { *[Symbol.iterator]() { yield "A", yield* super[Symbol.iterator]() } }; class B extends A { *__iter__() { yield "B", yield* super.__iter__() } }; [[...new B()], list(new B())] ~ [['B', 'A', 'Root'], ['B', 'A', 'Root']]
js class K extends bases(Root, Base) {}; new (Object.getPrototypeOf(K))() ~ !TypeError: cannot create 'Root' instances
''', statics=r'''
js class A extends Base { static shared = 2;static kind = str;static other = 3;static make() { return "heir" } }; const a = new A(); [a.shared, a.kind, a.other, a.make(), py("x.shared, x.other", a)] ~ [2, <class 'str'>, None, 'heir', (2, 3)]
js class P { __get__(o) { return o ? "instance" : "class" } }; class A extends object { static p = new P();static w = Where();static c = classmethod(c => c.name) }; [A.p, A.w, new A().p, new A().w, A.c(), new A().c(), py("x.p, x().p", A)] ~ ['class', 'class', 'instance', 'instance', 'A', 'A', ('class', 'instance')]
js class A extends object { static d = 1 }; A.d = Where(); const was = [A.d, new A().d]; py("setattr(x, 'd', 5)", A); [was, A.d, new A().d] ~ [['class', 'instance'], 5, 5]
js class A extends object { static d = Where();static e = Where() }; A.d = () => 1; delete A.e; [A.d(), new A().d(), A.e, py("x().d(), hasattr(x, 'e')", A)] ~ [1, 1, None, (1, False)]
js class A extends object { __contains__() { return true } static __doc__ = "a" }; class B extends A { static __contains__ = undefined }; py("x.__contains__, x.__doc__", B) ~ (None, None)
js class A extends Base { static method(o) { return super.method(o) } static mro() { return super.mro().length } static none() { return super.none } }; [A.method(), A.mro(), A.none()] ~ ['method', 3, None]
''', changes=r'''
js class A extends Logged { static log = [];static old = 1;m() {} }; A.x = 1; A.old = 2; A.f = () => 3; A.double = 2; delete A.x; delete A.m; delete A.nothing; [A.log, A.x, A.old, A.f(), A.double] ~ [['x', 'old', 'f', 'double', 4, '-x'], None, 2, 3, 1]
js class E extends Enum { static a = 1 }; E.a = 2 ~ !AttributeError: cannot reassign member 'a'
js class A extends object {}; class B extends object { m() { return 1 } }; class C extends A {}; C.__name__ = C.__qualname__ = "D"; C.__bases__ = tuple([B]); [C, C.name, new C().m(), Object.keys(C)] ~ [<class 'js.D'>, 'D', 1, []]
''', members=r'''
A = J('B => class extends B { get p() { return 1 } set p(v) {} get r() {} }')(object); isinstance(A.p, property), A.p.fget(A()), A.r.fset, A.p.__name__, type('B', (A,), {'r': A.r.setter(lambda self, value: 0)}).r.fset(0, 0) ~ (True, 1, None, 'p', 0)
js class L extends list { pop(...a) { return super.pop(...a) } sort(...a) { return super.sort(...a) } }; [py("x.pop(0), x.sort(reverse=True), x, inspect.isfunction(type(x).pop)", new L([1, 9, 10])), new L().pop(), new L([9, 10]).sort((a, b) => b - a)] ~ [(1, None, [10, 9], True), None, [10, 9]]
js class S extends str { replace(...a) { return super.replace(...a) } }; class B extends bytearray { find(a) { return super.find(a) } }; [py("x.replace('a', 'b')", new S("aa")), new S("aa").replace("a", "b"), py("x.find(b'a')", new B(1)), new B(1).find(x => !x)] ~ ['bb', 'ba', -1, 0]
js class D extends dict { get(k) { return super.get(k, 7) } }; [new D().get("a"), py("x.get('a')", new D()), new D().keys] ~ [7, 7, None]
''', names=r'''
js const P = type("P", tuple(), {name: Column(), length: Column()}); class A extends P {}; class B extends object { static name = Column() }; class C extends B {}; [P, A, B, C].map(K => [K.name == 1, K.__name__, new K().name]) ~ [['= 1', 'P', 'value'], ['= 1', 'A', 'value'], ['= 1', 'B', 'value'], ['= 1', 'C', 'value']]
js const names = [py("property()"), py("lambda self: 1"), py("functools.cached_property(len)"), types.DynamicClassAttribute()]; names.flatMap(name => [type("P", tuple(), {name}), class A extends object { static name = name }]).map(K => K.name + (class B extends K {}).name).join() ~ 'PB,AB,PB,AB,PB,AB,PB,AB'
js class A extends object { static name = "a" }; class B extends A {}; class C extends type("P", tuple(), {name: "p"}) {}; [A.name, B.name, C.name, py("x.name", B), A.__name__] ~ ['a', 'B', 'p', 'a', 'A']
js class A extends object {}; class B extends A {}; py("setattr(x, 'name', Column())", A); const was = B.name == 1; py("delattr(x, 'name')", A); [was, A.name, B.name] ~ ['= 1', 'A', 'B']
js class A extends object { static name = Column() }; Object.defineProperty(A, "name", {value: "B", configurable: true}); [A.name == 1, A.__name__] ~ ['= 1', 'B']
js class E extends Enum { static a = auto();static name = auto();static b = auto();static length = auto() }; [...E].map(member => member._name_ + member.value) ~ ['a1', 'name2', 'b3', 'length4']
js class A extends object { static __annotations__ = {name: str, length: int, prototype: int, constructor: int, new: int} }; const a = new (dataclasses.dataclass(A))("n", 1, 2, 3, 4); [a, A.name, A.prototype === Object.getPrototypeOf(a)] ~ [A(name='n', length=1, prototype=2, constructor=3, new=4), 'A', True]
js class A extends object { m() {} }; py("[hasattr(x, name) for name in ('name', 'length', 'prototype', 'constructor', 'new')], hasattr(x(), 'constructor'), x.m.__qualname__, x.m.__module__", A) ~ ([False, False, False, False, False], False, 'A.m', 'js')
''', given=r'''
js class A extends object { static s = 1 }; py("setattr(x, 'p', 2), setattr(x, 's', 3)", A); [A.p, new A().p, A.s, new A().s, Object.keys(A)] ~ [2, 2, 3, None, ['s', 'p']]
js class A extends type("M", tuple([Map]), {}) {}; py("setattr(x, 'p', 2), setattr(x, 'c', classmethod(lambda cls: cls.__name__))", A); [new A().p, new A().c()] ~ [2, 'A']
js class A extends object { static d = 1 }; class B extends A { static d = Where() }; class C extends B {}; A.e = 1; py("setattr(x, 'e', Where())", B); [A.d, B.d, C.d, new C().d, C.e] ~ [1, 'class', 'class', 'instance', 'class']
js class A extends object {}; class B extends A { static d = Where() }; A.d = 1; [B.d, Object.hasOwn(B, "d"), Object.getOwnPropertyDescriptor(B, "d").value] ~ ['class', True, 'class']
js class A extends object { static c = classmethod(py("lambda cls: cls.__name__"));static s = py("staticmethod(lambda: 's')");static f = py("lambda self: 'f'");static d = Column() }; class B extends A {}; for (const k of "csfd") { const was = A[k];A[k] = 1;A[k] = was }; [B.c(), new B().s(), new B().f(), new B().d] ~ ['B', 's', 'f', 'value']
js class A extends object { static f = py("lambda self: 'f'") }; const was = Object.getOwnPropertyDescriptor(A, "f"); Object.defineProperty(A, "f", {value: self => typeof self}); const now = py("x().f()", A); Object.defineProperty(A, "f", was); [now, new A().f()] ~ ['object', 'f']
js class A extends object { static d = Failing();static name = Failing() }; [Object.getOwnPropertyNames(A), "d" in A, Object.hasOwn(A, "d"), py("[*vars(x)][:2]", A)] ~ [['length', 'name', 'prototype', 'd'], True, True, ['d', 'name']]
js class A extends object { static handler = null }; class B extends A { handler() { return 1 } }; [B.handler, py("x.handler(x())", B)] ~ [None, 1]
js class A extends object { static a = Where();static b = 1;static c = Where() }; py("setattr(x, 'a', 1), setattr(x, 'b', Where())", A); py("[name for name in vars(x) if name[0] != '_']", A) ~ ['a', 'b', 'c']
js class A extends object {}; const names = A.__dict__; A.a = () => 1; A.prototype.b = 2; py("'a' in x, type(x['a']), x.get('b'), x.get('c', 3), sorted(x)[-2:]", names) ~ (True, <class 'staticmethod'>, 2, 3, ['a', 'b'])
js const M = type("M", tuple([type]), {__getattribute__: py("lambda cls, name: (object if name == 'p' else type).__getattribute__(cls, name)")}); class A extends bases(kw({metaclass: M})) {}; py("setattr(x, 'p', len), setattr(x, 'p', Where()), type(x.p).__name__", A)[2] ~ 'Where'
js class A extends abc.ABC { static a = abc.abstractmethod(py("lambda self: 1")) }; class B extends A {}; class C extends B {}; for (const K of [A, B, C]) K.__name__ += "2"; [A.name, C.__name__, [...C.__abstractmethods__]] ~ ['A2', 'C2', ['a']]
''')
