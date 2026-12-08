"""Proves functions that pass arrays on to each other one by one. Callers rely on what is proved."""

from functools import partial
from itertools import accumulate
from types import SimpleNamespace

from z3 import And, BitVec, Bool, Extract, Not, Or, ZeroExt

from ..values import Value, formula
from .memory import Bytes, Cells, ForAll, Partial, Pointer, Struct, Unknown, is_within, word
from .semantics import undefined


def resized(term, bits=32):
    return ZeroExt(bits - term.size(), term) if bits >= term.size() else Extract(bits - 1, 0, term)


def given(name, bits=32):
    """The variable for an argument, field or ghost of the function to prove."""
    return BitVec(f"given {name}", bits)


class World:
    """What the functions share. Each proof has its own."""

    ghosts = ()

    def __init__(self):
        # By name: memory, layouts of what arguments point at, and parts into which arguments and fields point.
        self.parts, self.structs, self.targets = {}, {}, {}
        # What arguments and fields always are, as `facts()` tells.
        self.fixed = {}
        self.partly_writable = set()

    def zero(self, part):
        """From where pointers count."""
        return part.start

    def facts(self, a):
        return {}

    def struct(self, name):
        return Struct(name, self.structs[name], is_writable=True)


class Stage:
    """Numbers have to fit in 32 bits, and have so many in specifications. Pointers are offsets.

    `a` has the arguments, the fields of structs they point at, and the ghosts, as they are at the call."""

    # Parts of the world, some with a function of `a` that returns to which `(offset, size)` that is limited.
    changes = {}
    # Ghosts, and fields like `argument.field`.
    sets = ()
    # The struct that it initializes.
    this = None
    # Structs of the world that it gets at although no argument points at them.
    reached = ()
    # Numbers for arguments, of which one set applies.
    cases = ({},)
    # Parts that it sees in its own way, and those of them that are ghosts.
    view, notes = {}, ()
    options = {}

    def __init__(self, world, function):
        self.world, self.function, self.targets = world, function, world.targets
        # Pairs are passed as two arguments or as one.
        names = [(self.this if it.value == "this" else it.value, it.type.size) for it in function.parameters]
        self.parameters = [[(a + "0", 8), (a + "1", 8)] if b == 16 else [(a, b)] for a, b in names]

    def pre(self, s, a):
        return {}

    def post(self, s, a, new, result):
        """`new` is like `a`, but at the return."""
        return {}

    def cuts(self, a):
        return []

    def given(self, s, a):
        """About ghosts of its own."""
        return {}

    def proved(self, s, a, new, result):
        return self.post(s, a, new, result)

    def number(self, s, name, value):
        """And whether it is one."""
        term = value.term
        if target := self.targets.get(name):
            term = s.offset(term, target) - self.world.zero(target)
        return resized(term), And(Not(formula(value.poison)), term.size() < 64 or Extract(63, 32, term) == 0)

    def any_value(self, s, name, size, variable):
        variable = self.world.fixed.get(name, variable)
        if target := self.targets.get(name):
            return s.point(s.moved(Pointer(target.region, 0, 0), resized(variable, 64) + self.world.zero(target), 1))
        return Value.of(resized(variable, 8 * size))

    def fields(self, s, name, address):
        """Names, addresses and sizes."""
        for field, (at, size) in self.world.structs[name][2].items():
            yield field, s.point(s.moved(s.pointer(address), at)), size

    def struct(self, s, name, address):
        """And whether it has numbers."""
        fields = {a: self.number(s, f"{name}.{a}", s.load(b, c, 1)) for a, b, c in self.fields(s, name, address)}
        return SimpleNamespace(**{a: b for a, (b, _) in fields.items()}), And([it for _, it in fields.values()])

    def named(self, values):
        given = {a: b for parts, it in zip(self.parameters, values) for (a, _), b in zip(parts, it.split(parts[0][1]))}
        return given | {it: Value.of(self.world.struct(it).region.anchor) for it in self.reached}

    def arguments(self, s, values, without=None):
        read = lambda a, b: self.struct(s, a, b.term) if a in self.world.structs else self.number(s, a, b)
        all_ = {name: read(name, it) for name, it in self.named(values).items() if name != without}
        others = {it: s[it] for it in self.world.ghosts} | {"are_fine": And([it for _, it in all_.values()])}
        return SimpleNamespace(**{name: it for name, (it, _) in all_.items()} | others)

    def requires(self, s, a):
        is_case = lambda it: And([getattr(a, name) == number for name, number in it.items()])
        facts = {"arguments": a.are_fine, "case": Or(list(map(is_case, self.cases)))}
        return facts | self.world.facts(a) | self.pre(s, a)

    def call(self, s, it, values):
        """In place of the function."""
        world, a = self.world, self.arguments(s, values, self.this)
        structs = {name: it.term for name, it in self.named(values).items() if name in world.structs}
        places = {s.pointer(it).part for it in structs.values()} - {*world.parts.values()}
        s.require("the structs are apart", len(places) == len(structs))
        s.run.require_all(s, f"precondition of {self.function.source_name}", partial(self.requires, a=a))
        for name, ranges in self.changes.items():
            part = world.parts[name]
            s.require(f"{name} may be changed", part.is_writable and bool(ranges or part not in world.partly_writable))
            for offset, size in ranges(a) if ranges else ():
                cells = [s.fresh(name, 8 * part.cell_size) for _ in range(size // part.cell_size)]
                cells = Value.join(Value.of(it, not part.is_initialized and Bool(f"{it}.poison")) for it in cells)
                s.store(s.point(Pointer(part.region, offset, part.start)), cells, 1)
            if not ranges and isinstance(part, (Cells, Partial)):
                s.memory[part] = Unknown(str(s.fresh(name, 1)), None if part.initial.has_poison is not False else False)
            if type(part) is Bytes:
                s.store(s.point(Pointer(part.region, part.start, part.start)), undefined(part.stop - part.start), 1)
            for field, (_, size) in part.fields.items() if isinstance(part, Struct) else ():
                s.set_field(part, field, s.fresh(field, 8 * size))
        for struct, start in structs.items():
            for field, address, size in self.fields(s, struct, start):
                if (name := f"{struct}.{field}") in self.sets:
                    s.store(address, self.any_value(s, name, size, s.fresh(name, min(8 * size, 32))), 1)
        s.ghosts |= {it: Value.of(s.fresh(it, 32)) for it in self.sets if it in world.ghosts}
        value, new = self.any_value(s, "result", it.type.size or 4, s.fresh("result", 32)), self.arguments(s, values)
        result = self.number(s, "result", value)[0]
        renewed = {world.parts[name] for name, ranges in self.changes.items() if not ranges}
        for condition in self.post(s.copy(is_frozen=True), a, new, result).values():
            assert not isinstance(condition, ForAll) or condition.part in renewed
        s.run.assume_all(s, lambda s: world.facts(new) | self.post(s, a, new, result))
        return value if it.type.bits else None

    def specification(self, case):
        """Parts, entry, cuts and postcondition."""
        world, a, values, cuts = self.world, SimpleNamespace(), [], []
        names = [it[0][0] for it in self.parameters if it[0][0] in world.structs]
        structs = {it: world.struct(it) for it in [*names, *self.reached]}
        for name, part in world.parts.items():
            part.is_writable = name in self.changes or name in self.notes
            if ranges := self.changes.get(name):
                world.partly_writable.add(part)
                part.check = partial(check, part, part.check, partial(ranges, a))
        for name, it in structs.items():
            fields = [place for field, place in it.fields.items() if f"{name}.{field}" in self.sets]
            fields = [(0, it.stop)] if len(fields) == len(it.fields) else list(accumulate(sorted(fields), adjoined))
            it.check, it.initial = partial(check, it, it.check, fields.copy), undefined(it.stop).bytes

        def argument(s, name, size):
            if name in structs:
                return s.point(Pointer(structs[name].region, 0, 0))
            return self.any_value(s, name, size, word(case.get(name, given(name, min(8 * size, 32)))))

        def enter(s):
            s.ghosts |= {it: Value.of(given(it)) for it in world.ghosts}
            values[:] = [Value.join(argument(s, *it) for it in parts) for parts in self.parameters]
            for name in structs.keys() - {self.this}:
                for field, (_, size) in structs[name].fields.items():
                    s.set_field(structs[name], field, argument(s, f"{name}.{field}", size).term)
            vars(a).update(vars(self.arguments(s, values, self.this)))
            cuts[:] = cuts or self.cuts(a)
            s.enter(self.function, values)
            return self.requires(s.copy(is_frozen=True), a) | self.given(s.copy(is_frozen=True), a)

        def postcondition(s):
            new, (result, is_fine) = self.arguments(s, values), self.number(s, "result", s.result or Value.zero(4))
            kept = [getattr(a, it) == getattr(new, it) for it in world.ghosts if it not in self.sets]
            return {"results": And(new.are_fine, is_fine, *kept)} | world.facts(new) | self.proved(s, a, new, result)

        return [*structs.values(), *world.parts.values()], enter, cuts, postcondition


def adjoined(a, b):
    return (a[0], a[1] + b[1]) if sum(a) == b[0] else b


def check(part, check_bounds, ranges, state, offset, size, is_store):
    check_bounds(state, offset, size, is_store)
    if is_store:
        state.require(f"the rest of {part.name} stays", Or([is_within(a, offset, size, a + b) for a, b in ranges()]))
