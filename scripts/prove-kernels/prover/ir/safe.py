"""For Rust without `unsafe`, whose types are trusted. Poison only stands for stale bytes of a `Window`.

What is proved: they decide nothing, and get nowhere but into windows. All memory that is not needed for that is loose:
clean, different each time it is read, and without pointers to memory that is tracked.
"""

import re
from dataclasses import dataclass, field
from typing import Callable

import z3
from z3 import And, BitVec, BitVecNumRef, If, Implies, Not, Or, ULE, ULT

from ..engine import NoProof, Stuck
from ..values import Value, any_of, formula, known, variables
from . import engine, semantics, state
from .memory import SIZE_MAX, Bytes, ForAll, Hostile, Partial, Pointer, Region, Unknown, Written, look_up, word
from .modular import members
from .semantics import name_of, wrapped


class Again(NoProof):
    """With more loose memory, or more pointers that are not to be used."""


class Loose(Hostile):
    def check(self, *_):
        pass

    def store(self, s, pointer, value):
        s.give_away(value, False)


class Spill(Loose):
    """For debuggers."""

    load, store = None, Loose.check


class Mixed(Bytes):
    def __init__(self, initial, is_writable, loose):
        super().__init__(0, initial, is_writable)
        self.loose = loose

    def check(self, s, offset, size, is_store):
        if len(self.loose) < self.stop:
            if not (isinstance(offset, int) or s.run.kernel.tracks_arrays):
                self.loose |= set(range(self.stop))
                raise Again
            super().check(s, offset, size, is_store)

    def loose_at(self, s, pointer, size):
        if len(self.loose) == self.stop:
            return range(size)
        offsets = [pointer.offset] if isinstance(pointer.offset, int) else self.candidates(s, pointer, size)[0]
        found = {tuple(at for at in range(size) if it + at in self.loose) for it in offsets}
        return found.pop() if len(found) == 1 else s.fail("the elements are alike")

    def load(self, s, pointer, size, lane_size):
        loose = self.loose_at(s, pointer, size)
        fresh = loose and ELSEWHERE.parts[0].load(s, pointer, size, lane_size)
        if len(loose) == size:
            return fresh
        kept = super().load(s, pointer, size, lane_size)
        return Value([(fresh if at in loose else kept).bytes[at] for at in range(size)])

    def store(self, s, pointer, value):
        if loose := self.loose_at(s, pointer, len(value)):
            s.give_away(Value([value.bytes[at] for at in loose]), False)
        if len(loose) < len(value):
            super().store(s, pointer, Value([ZERO if at in loose else it for at, it in enumerate(value.bytes)]))


class Window(Partial):
    def __init__(self, name):
        super().__init__(0, SIZE_MAX, 0)
        self.writable = None
        Region(name, self)

    def check(self, *_):
        pass

    def initialized(self, s):
        node = s.content(self)
        return lambda at: look_up(node, word(at), If, lambda node, at: Or([it(at) for it in node.facts]))

    def fill(self, s, offset, size, is_clean, source=None):
        if self.writable:
            (start, stop), at = self.writable, word(offset)
            s.require(
                f"store is in {self.name}", Or(size == 0, And(ULE(start, at), ULE(at, stop), ULE(size, stop - at)))
            )
        s.memory[self] = Written(s.content(self), offset, size, is_clean)


ELSEWHERE, ZERO = Region("elsewhere", Loose(0, 0, True)), (semantics.UNDEF, 0, False)


def is_number(term):
    return isinstance(term, BitVecNumRef) or semantics.is_choice(term) and all(map(is_number, term.children()[1:]))


def ingredients(term, found={}):
    """The variables outside of conditions."""
    if term.get_id() not in found:
        parts = [ingredients(it) for it in term.children() if not z3.is_bool(it)]
        found[term.get_id()] = term, frozenset().union(*parts) if parts else variables(term)
    return found[term.get_id()][1]


def terms_of(value):
    return {id(it[0]): it[0] for it in value.bytes}.values()


class State(state.State):
    def anchors(self, term):
        return {it for it in ingredients(term) if it[0] == "&" or it in self.run.lost}

    def violates(self, what, condition):
        return False

    def require_alignment(self, pointer, align):
        pass

    def require_lifetime(self, value, depth):
        pass

    def constant(self, it):
        is_looked_at = lambda name: name in self.frame.function.module.bodies or re.search(self.run.kernel.tables, name)
        if it.kind == "global" and not is_looked_at(it.value):
            return Value.of(BitVec(it.value, 64))
        return Value([ZERO if byte[2] else byte for byte in super().constant(it).bytes])

    def promised(self, value, type_, attributes):
        if "noundef" in attributes and value.poison is not False:
            line = engine.source(self.frame.function, self.frame.instruction)
            if not any(it in line for it in self.run.kernel.may_be_stale):
                value = super().promised(value, type_, {"noundef": ()})
        if "noundef" in attributes and value.poison is False:
            if "range" in attributes:
                limits = [int(it) for it in attributes["range"] if it[-1].isdigit() and it[0] != "i"]
                term = semantics.number(value, type_.bits)
                self.assume(Or([ULT(term - a, b - a) for a, b in zip(limits[::2], limits[1::2])]))
            if attributes.keys() & {"nonnull", "dereferenceable"} and not self.pointer(value.term).region:
                self.assume(value.term != 0)
        return value

    def taken_apart(self, term):
        if semantics.is_choice(term) and not all(
            self.pointer(it).region or is_number(it) for it in term.children()[1:]
        ):
            return Pointer(None, term, 0)
        return super().taken_apart(term)

    def locate(self, address, size, align, is_store):
        if self.pointer(address.term).region or self.anchors(address.term):
            return super().locate(address, size, align, is_store)
        self.require("the address is clean", Not(formula(address.poison)))
        return Pointer(ELSEWHERE, address.term, 0)

    def load(self, address, size, *options):
        if semantics.is_choice(it := address.term) and not self.pointer(it).region and self.anchors(it):
            a, b = (self.load(Value.of(way, address.poison), size, *options) for way in it.children()[1:])
            return semantics.chosen(it.arg(0), a, b)
        return super().load(address, size, *options)

    def span(self, address, size, is_store):
        if isinstance(part := self.locate(address, size, 1, is_store).part, Hostile):
            return part
        self.lend(address, is_store)
        return ELSEWHERE.parts[0]

    def copy_bytes(self, to, from_, size, may_overlap):
        super().copy_bytes(to, from_, size, True)

    def allocate(self, name, type_, align):
        key, run = (len(self.frames) - 1, self.frame.function, name), self.run
        if len(run.loose.get(key[1:], ())) == type_.stride > 0:
            self.assume((address := BitVec(f"{key[0]}.{key[1].name}%{name}", 64)) != 0)
            return Value.of(address)
        if key not in run.locals:
            part = Mixed(Value([ZERO] * type_.stride), True, run.loose.setdefault(key[1:], set()))
            part = Spill(0, type_.stride, True) if ".dbg.spill" in name else part
            run.locals[key] = Region(f"{len(run.locals)}%{name}", part, align=align, depth=key[0])
        return super().allocate(name, type_, align)

    @staticmethod
    def computes(it):
        return "float" not in [a.type.kind for a in (it, *it.operands) if a.type]

    def compute(self, it, values):
        if not self.computes(it):
            return wrapped(self.fresh("float", it.type.bits), Value.join(values).poison)
        if it.opcode == "icmp" and len(values[0]) == 8 and self.pointer(values[0].term).region:
            return self.compare(it.detail, *values)
        result = super().compute(it, values)
        if it.opcode == "and" and it.type.bits % 8 == 0 and result.poison is not False:
            is_zero = lambda byte: And(byte.term == 0, Not(formula(byte.poison)))
            pairs = zip(*(a.split(1) for a in values))
            return result.poisoned(
                [known(And(formula((a + b).poison), Not(Or(is_zero(a), is_zero(b))))) for a, b in pairs]
            )
        return result

    def merge(self, holds, other):
        for a, b in ((self, other), (other, self)):
            a.memory |= {it: it.initial for it in b.memory.keys() - a.memory.keys() if isinstance(it, Window)}
        super().merge(holds, other)

    def give_away(self, value, is_shared):
        """To code that is not looked at, which may change what it points to unless that is shared."""
        self.require("what is given away is clean", Not(formula(value.poison)))
        for term in filter(self.anchors, terms_of(value)):
            self.lend(Value.of(term), not is_shared)

    def lend(self, address, is_mutable, size=None, but=()):
        """What a reference is for, `but` some offsets."""
        self.require("the address is clean", Not(formula(address.poison)))
        if not self.anchors(address.term):
            return
        pointer = self.pointer(address.term) if len(address) == 8 else Pointer(None, 0, 0)
        if not pointer.region or isinstance(part := pointer.part, Window):
            self.fail("no pointer to a window is given away")
        if isinstance(part, Mixed) and part in self.memory:
            start, size = (pointer.offset, size) if size and isinstance(pointer.offset, int) else (0, part.stop)
            tracked = [start + it for it in range(size) if it not in but and start + it not in part.loose]
            if is_mutable and part.is_writable and tracked:
                if pointer.region.depth < 0:
                    self.fail(f"{part.name} is not given away")
                part.loose |= set(tracked)
                raise Again
            self.give_away(Value([self.memory[part][it] for it in tracked]), True)

    def unknown(self, type_):
        result = Value([ZERO] * type_.size)
        for at, it in members(type_):
            result.bytes[at : at + it.size] = wrapped(self.fresh("result", it.bits)).bytes
        return result

    def pass_on(self, operand, value, but=()):
        attributes = operand.attributes
        size = int(attributes.get("dereferenceable", "0")[0])
        if "sret" in attributes:
            self.store(value, ELSEWHERE.parts[0].load(self, None, attributes["sret"].size, attributes["align"]), 1)
        elif "dead_on_return" in attributes:
            self.give_away(self.load(value, size, 1), False)
        elif operand.type.kind == "ptr":
            self.lend(value, "readonly" not in attributes, size, but)
        else:
            self.give_away(value, False)

    def is_clean(self, address):
        """A function of the distance from it."""
        if semantics.is_choice(address) and not self.pointer(address).region:
            a, b = map(self.is_clean, address.children()[1:])
            return lambda at: If(address.arg(0), a(at), b(at))
        pointer = self.pointer(address)
        if not pointer.region or not isinstance(pointer.part, Window):
            return lambda at: z3.BoolVal(False)
        return lambda at, it=pointer.part.initialized(self): it(pointer.offset + at)

    def new_window(self, is_clean, name=None):
        name = name or self.fresh("window", 1).decl().name()
        if (part := self.run.windows.setdefault(name, Window(name))) in self.memory:
            raise NoProof(f"{name} is in use")
        self.memory[part] = Unknown("", None, (is_clean,))
        return self.point(Pointer(part.region, 0, 0))


class Run(engine.Run):
    State = State

    def __init__(self, kernel):
        self.loose, self.lost, self.windows = {}, set(), {}
        while True:
            try:
                return super().__init__(kernel)
            except Again:
                pass

    def step(self, s):
        if s.frame.instruction.opcode == "unreachable":
            raise Stuck
        return super().step(s)

    def callee(self, s, it):
        function = super().callee(s, it)
        place = function and f"{function.name} {(function.location or [''])[0]}:{function.source_name}"
        return None if function and re.search(self.kernel.skipped, place) else function

    def call(self, s, it, values):
        name = name_of(it)
        if name == "llvm.assume":
            return s.assume(Implies(Not(formula(values[0].poison)), semantics.truth(values[0])))
        if name and name.startswith("llvm.lifetime") and not s.anchors(values[0].term):
            return None
        if not name or name.startswith("llvm.") or name in self.kernel.contracts:
            return super().call(s, it, values)
        return self.skip(s, it, values)

    def skip(self, s, it, values):
        for operand, value in zip(it.operands, values):
            s.pass_on(operand, value)
        return s.unknown(it.type)

    def arrive(self, s, cut):
        for name, place in cut.owners(s).items() if isinstance(cut, Handover) else ():
            s.store(place, s.new_window(s.is_clean(s.load(place, 8, 8).term), f"{name} at {cut.at}"), 8)
        super().arrive(s, cut)

    def covers_arrivals(self, node):
        """A pointer has to be to the same region on all ways."""
        if not super().covers_arrivals(node):
            return False
        kept, lost = dict(node.joined.slots()), len(self.lost)
        for s in (it for states in node.arrivals.values() for it in states):
            for key, bytes_ in s.slots():
                for start, stop in node.forgotten.get(key, {}).items() if key in kept else ():
                    new, old = Value(kept[key][start:stop]).term, Value(bytes_[start:stop]).term
                    is_same = (
                        stop - start == 8 and s.pointer(new).region and s.pointer(new).region is s.pointer(old).region
                    )
                    if not (is_same or is_number(old) or variables(new) & self.lost) and s.anchors(new) | s.anchors(
                        old
                    ):
                        self.lost |= variables(new) - s.anchors(new)
        if len(self.lost) > lost:
            raise Again
        return True

    def common(self, s, key, arrivals):
        result = super().common(s, key, arrivals)
        for start, stop in s.node.forgotten[key].items():
            for name in variables((cell := Value(result[start:stop])).term) & self.lost:
                result[start:stop] = Value.of(BitVec(name, 8 * len(cell)), cell.poisons).bytes
        return result

    def check_termination(self):
        if not self.kernel.may_loop:
            super().check_termination()


@dataclass
class Kernel(engine.Kernel):
    Run = Run
    # Patterns for `symbol file:function` not to look into, and for the names of constants to look into.
    skipped: str = "$^"
    tables: str = "$^"
    # Lines that compute with stale bytes.
    may_be_stale: tuple = ()
    may_loop: bool = False
    tracks_arrays: bool = True


@dataclass(eq=False)
class Handover(engine.Cut):
    """Where nothing is borrowed from `owners(state)`, so that it makes no difference which windows they have."""

    owners: Callable = None


class Clean(ForAll):
    """The bytes at the distances from an address for which `holds`."""

    def __init__(self, s, address, holds):
        pointer = s.pointer(address)
        super().__init__(pointer.region and pointer.part, lambda at: holds(at - pointer.offset))
        self.address, self.relative = address, holds

    def goals(self, s):
        at = s.fresh("at", 64)
        return [Implies(self.relative(at), s.is_clean(self.address)(at))]


class View:
    """Arguments, and fields of what they point to."""

    def __init__(self, s, spec, arguments):
        self.state, self.values, self.name = s, dict(arguments), spec.function.source_name
        self.places = {
            name: s.point(s.moved(s.pointer(arguments[it].term), at))
            for it, fields in spec.records.items()
            for name, (at, _) in fields.items()
        }
        sizes = {name: size for it in spec.records.values() for name, (_, size) in it.items()}
        self.values |= {name: s.load(it, sizes[name], 1) for name, it in self.places.items()}

    def __getattr__(self, name):
        return self.values[name].term

    __getitem__ = __getattr__

    def clean(self, name, holds):
        return Clean(self.state, self[name], holds)


@dataclass
class Spec:
    function: object
    # Offsets and sizes of the fields to track, by parameter. That for the result is `return`.
    records: dict = field(default_factory=dict)
    # Parameters that point into a window, each with a function that returns the range that may be written.
    slices: dict = field(default_factory=dict)
    # Fields that own a window. They are among those that change.
    owners: tuple = ()
    changes: tuple = ()
    precondition: Callable = lambda old: {}
    # Of symbols that mean nothing to callers.
    definitions: Callable = lambda old: {}
    # `result` is one of the values.
    postcondition: Callable = lambda old, new: {}
    # Takes `old()` and `now(state)`, which return views.
    cuts: Callable = lambda old, now: []
    options: dict = field(default_factory=dict)

    def __post_init__(self):
        returned = {"return": it.value for it in self.function.parameters if "sret" in it.attributes}
        self.records = {returned.get(name, name): it for name, it in self.records.items()}

    def tracked(self, parameter):
        return {it for at, size in self.records.get(parameter, {}).values() for it in range(at, at + size)}

    def kernel(self, name, contracts, **options):
        assert set(self.owners) <= set(self.changes)
        windows, records, arguments, first = {it: Window(it) for it in (*self.slices, *self.owners)}, {}, {}, []
        for it in self.function.parameters:
            if it.value in self.records:
                size, is_returned = int(it.attributes["dereferenceable"][0]), "sret" in it.attributes
                loose = set(range(size)) - self.tracked(it.value)
                records[it.value] = Mixed(Value([ZERO] * size), "readonly" not in it.attributes or is_returned, loose)
                Region(it.value, records[it.value])

        def enter(s):
            start = lambda part: s.point(Pointer(part.region, 0, 0))
            for parameter, fields in self.records.items():
                for name, (at, size) in fields.items():
                    value = start(windows[name]) if name in windows else Value.of(BitVec(name, 8 * size))
                    s.content(records[parameter], to_change=True)[at : at + size] = value.bytes
            for it in self.function.parameters:
                part = (windows | records).get(it.value)
                arguments[it.value] = start(part) if part else wrapped(BitVec(it.value, it.type.bits))
            first[:] = [View(s, self, arguments)]
            for name, writable in self.slices.items():
                windows[name].writable = writable(first[0])
            s.enter(self.function, list(arguments.values()))
            return self.definitions(first[0]) | self.precondition(first[0])

        def postcondition(s):
            old, new = first[0], View(s, self, arguments | {"result": s.result or Value([])})
            s.give_away(Value.join(new.values[it] for it in new.places if it not in windows), False)
            s.require("the result is clean", Not(formula(new.values["result"].poison)))
            assert "ptr" not in self.function.type.text
            kept = {f"{it} is kept": new[it] == old[it] for it in old.places if it not in self.changes}
            return kept | self.postcondition(old, new)

        cuts = self.cuts(lambda: first[0], lambda s: View(s, self, arguments))
        options |= self.options | {"contracts": contracts | self.options.get("contracts", {})}
        return Kernel(
            name, self.function, [*windows.values(), *records.values()], [enter], cuts, postcondition, **options
        )

    def apply(self, s, call, values):
        arguments = {it.value: value for it, value in zip(self.function.parameters, values, strict=True)}
        for it, operand in zip(self.function.parameters, call.operands):
            if it.value not in self.slices:
                s.pass_on(operand, arguments[it.value], self.tracked(it.value))
        old = View(s, self, arguments)
        s.require("the arguments are clean", Not(formula(any_of(it.poison for it in old.values.values()))))
        s.give_away(Value.join(old.values[it] for it in old.places if it not in self.owners), False)
        s.run.require_all(s, f"precondition of {self.function.source_name}", lambda _: self.precondition(old))
        facts = {it: [] for it in (*self.slices, *self.owners)}
        is_clean = lambda name, start=0: lambda at: Or([it(start + at) for it in facts[name]])
        for name, writable in self.slices.items():
            start, stop = writable(old)
            pointer = s.locate(arguments[name], 0, 1, True)
            pointer.part.fill(s, z3.simplify(word(pointer.offset + start)), stop - start, is_clean(name, start))
        for name in self.changes:
            pointer = name in self.owners and s.pointer(old[name])
            if pointer and pointer.region and isinstance(pointer.offset, int):
                # It makes no difference whether it moved.
                s.memory[pointer.part] = Written(Unknown("", None), 0, word(-1), is_clean(name))
            else:
                new = s.new_window(is_clean(name)) if pointer else Value.of(s.fresh(name, old[name].size()))
                s.store(old.places[name], new, 1)
        new = View(s, self, arguments | {"result": s.unknown(call.type)})
        for it in self.postcondition(old, new).values():
            if isinstance(it, Clean):
                [name] = [name for name in facts if new[name].eq(it.address)]
                facts[name].append(it.relative)
            else:
                s.assume(it)
        return new.values["result"]
