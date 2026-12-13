"""Proves functions one by one. Each relies on what is proved about the functions and the assembly that it calls."""

import re
from dataclasses import dataclass, field, replace
from functools import cached_property, partial
from itertools import combinations
from typing import Callable

import z3
from z3 import And, BitVec, BitVecVal, Bool, If, Implies, Not, Or, UGE, UGT, ULE, ULT

from .. import memory
from ..build import head, witness_index
from ..contract import Contract
from ..engine import NoProof
from ..proved import serial
from ..values import Value, formula, known, variables
from .engine import Kernel
from .memory import SIZE_MAX, Bytes, Cells, Hostile, Pointer, Region, word
from .semantics import truth, undefined, wrapped

# Not all processors have them. AVX goes with AVX2.
FEATURES = frozenset(["avx2", "bmi", "bmi2", "lzcnt"])


class Borrowed(Hostile):
    """A region of the machine code, or any of several."""

    def __init__(self, start, stop, *originals):
        super().__init__(start, stop, originals[0].is_writable, name=originals[0].name)
        self.original, self.originals = originals[0], list(originals)

    def address(self, offset):
        return z3.simplify(self.region.anchor + offset)

    def check(self, state, offset, size, is_store):
        if is_store and not self.is_writable:
            state.fail(f"store is in {self.name}")
        if not isinstance(size, int):
            state.establish(f"access is in {self.name}", self.original.holds(self.address(offset), size))

    def load(self, state, pointer, size, lane_size):
        address, table = self.address(pointer.offset), self.original
        if not isinstance(table, memory.Table):
            return memory.load_from_any(state, self.originals, address, size)
        within = memory.constant_part(word(pointer.offset)) % table.row_size
        start = z3.simplify(address - within)
        state.establish(f"load is in {self.name}", And(within + size <= table.row_size, table.has_row_at(start)))
        row = (
            table.row(state, start)
            if hasattr(table, "at")
            else BitVec(f"{table.name}[{serial(start)}]", 8 * table.row_size)
        )
        state.assume(table.invariant(row, start))
        return (Value.of(row) + Value.zero(size))[within : within + size]

    def store(self, state, pointer, value):
        self.original.store(state, self.address(pointer.offset), value)

    def initialized(self, state):
        frontier = state[self.original] if self.is_writable else self.original.end
        return lambda at: ULT(self.address(at), frontier)

    def fill(self, state, offset, size, is_clean, source=None):
        start, index, tape = self.address(offset), state.fresh("index", 64), self.original
        if hasattr(tape, "fill"):
            return tape.fill(state, start, size, is_clean, source)
        state.require(f"store is in {self.name}", ULE(tape.floor, start))
        state.require(f"{self.name} stays initialized", Implies(ULT(index, size), is_clean(index)))
        grows = And(ULE(start, state[tape]), UGT(start + size, state[tape]))
        state.ghosts[tape.name] = Value.of(If(grows, start + size, state[tape]))


class Place(Region):
    """An allocation that is all of such a region."""

    def __init__(self, *originals):
        align = 1 << 64 - originals[0].variable.size()
        super().__init__(originals[0].name, Borrowed(0, originals[0].size, *originals), align=align)
        self.originals, self.anchor = originals, originals[0].base
        if len(originals) > 1:
            self.anchor, self.parts[0].is_writable = BitVecVal(0, 64), False
        elif neighbors := getattr(originals[0], "neighbors", ()):
            self.exposed = Place(*originals, *neighbors)

    def shape(self):
        return And([And(*it.facts(), ULE(it.size, SIZE_MAX)) for it in self.originals])

    position = shape

    def any_offset(self, variable):
        return variable - self.anchor

    def holds(self, offset, size=0):
        return Or([it.holds(self.anchor + offset, size) for it in self.originals])


@dataclass
class Shape:
    """Of a struct."""

    size: int
    align: int
    # Offset, size of a cell, and how many there are if it is an array.
    fields: dict
    # The parts into which the cells of a field point.
    points: dict = field(default_factory=dict)
    # Terms, or parts to point at, for fields that are the same wherever the struct is used.
    fixed: dict = field(default_factory=dict)
    anchor: object = None

    def cells(self, name):
        at, size, *count = self.fields[name]
        return [(at + index * size, size) for index in range(*count or [1])]

    @cached_property
    def padding(self):
        return set(range(self.size)).difference(*(range(a, a + b) for it in self.fields for a, b in self.cells(it)))


class Record(Bytes):
    """An index does not leave its field."""

    def __init__(self, start, shape, initial, is_writable):
        super().__init__(start, initial, is_writable)
        self.arrays = [range(at, at + size * count[0]) for at, size, *count in shape.fields.values() if count]

    def candidates(self, state, pointer, size):
        array = next((it for it in self.arrays if pointer.start in it), None)
        first = array and pointer.start - (pointer.start - array.start) // pointer.stride * pointer.stride
        return super().candidates(state, replace(pointer, start=first, stop=array.stop) if array else pointer, size)


class Snapshot:
    """Of a struct."""

    def __init__(self, state, shape, address):
        self.shape, self.address, pointer = shape, address, state.pointer(address)
        if not pointer.region or not isinstance(pointer.offset, int):
            raise NoProof(f"it is not plain which struct is meant at {state.run.place(state)}")
        self.pointers = {name: [state.moved(pointer, at) for at, _ in shape.cells(name)] for name in shape.fields}
        self.values = {
            name: [it.part.load(state, it, shape.fields[name][1], 8) for it in cells]
            for name, cells in self.pointers.items()
        }

    def __getitem__(self, name):
        terms = [it.term for it in self.values[name]]
        return terms if len(self.shape.fields[name]) == 3 else terms[0]

    def field(self, _, name):
        return self[name]

    def is_set(self, *names):
        return Not(formula(Value.join(it for name in names for it in self.values[name]).poison))


@dataclass
class Call:
    arguments: dict
    # Snapshots by the name of the parameter, and addresses up to which tapes are initialized.
    old: dict
    new: dict = None
    result: Value = None
    # Only for what no other function relies on.
    state: object = None
    view: object = None

    def __getitem__(self, name):
        return self.arguments[name]

    @property
    def is_true(self):
        return formula(truth(self.result))


@dataclass
class Spec:
    name: str
    function: object
    # For parameters that point at a struct, its shape. For others the part into which they point, or the only value.
    parameters: dict
    precondition: Callable = lambda call: {}
    postcondition: Callable = lambda call: {}
    # Fields by parameter, and tapes.
    changes: dict = field(default_factory=dict)
    tapes: tuple = ()
    # To be proved one by one: numbers for parameters, `(parameter, field)`s and symbols.
    cases: tuple = ({},)
    cuts: Callable = lambda call: []
    # The names of what it relies on.
    uses: tuple = ()
    options: dict = field(default_factory=dict)
    # Start and end for regions that are somewhere else with each call.
    borrows: Callable = lambda call: {}
    # Regions of tapes for local variables.
    owns: dict = field(default_factory=dict)
    # Instances of the definitions of functions that only specifications have.
    given: Callable = lambda call: True
    # Those functions. `World.views` has others for calls, and sees to it that they fit the definitions.
    view: object = None

    @property
    def structs(self):
        return {name: it for name, it in self.parameters.items() if isinstance(it, Shape)}

    @property
    def returned(self):
        """The parameter for a result in memory."""
        return next((it.value for it in self.function.parameters if "sret" in it.attributes), None)

    def snapshots(self, state, arguments, tapes):
        structs = {name: Snapshot(state, it, arguments[name]) for name, it in self.structs.items()}
        return structs | {it.name: state[it] for it in tapes}


def substituted(term, pairs):
    """By the names of variables."""
    used = [pairs[it] for it in variables(formula(term)) & pairs.keys()]
    return z3.simplify(z3.substitute(formula(term), *used))


def named(*pairs):
    return {it[0].decl().name(): it for it in pairs}


def memcmp(state, call, values):
    a, b = (state.load(it, values[2].term.as_long(), 1) for it in values[:2])
    state.require("what is compared is initialized", Not(formula((a + b).poison)))
    state.assume((other := state.fresh("order", 32)) != 0)
    return Value.of(If(And([x == y for x, y in zip(a.lanes(8), b.lanes(8))]), 0, other))


def are_apart(a, b):
    return Or(ULE(a.end, b.base), ULE(b.end, a.base), a.base == a.end, b.base == b.end)


def array(name, size, align=1):
    return Region(name, Hostile(0, size), align=align)


def constant_array(name, size, align=1):
    return Region(name, Cells(0, size, align, True, False, name), align=align)


def as_value(state, it):
    return Value.of(it) if z3.is_expr(it) else state.point(Pointer(it.region, it.start, it.start))


def pointing(state, part, address, poison=False):
    return state.point(Pointer(part.region, address - part.region.anchor, part.start, 1), poison)


def members(type_):
    return [type_.member(it) for it in range(len(type_.fields))] or [(0, type_)] * bool(type_.size)


def listed(it):
    return it if isinstance(it, list) else [it]


class World:
    """What all functions of a module have in common: regions, symbols and facts about them."""

    def __init__(self, module):
        self.module, self.parts, self.facts, self.specs, self.contracts = module, [], {}, {}, {}
        self.borrowed, self.meanings, self.views = {}, {}, {}
        self.always = {it: self.has_feature for it in module.bodies if it.endswith("5cache4test")}
        self.always |= {"prove_witness": self.witness, "memcmp": memcmp}

    @property
    def tapes(self):
        return [it.original for it in self.borrowed.values() if it.is_writable]

    def add(self, region):
        self.parts += region.parts
        self.borrowed |= {it.original.name: it for it in region.parts if isinstance(it, Borrowed)}
        return region.parts[0]

    def keep_apart(self, a, b):
        self.facts[f"{a.name} is apart from {b.name}"] = are_apart(a, b)

    def function(self, file, name, declaration=""):
        functions = (self.module.function(it) for it in self.module.bodies)
        functions = [it for it in functions if it.location and str(it.location[0]).endswith(file)]
        line = lambda it: head(it.location[0].read_text().split("\n"), it.location[1])
        [found] = [it for it in functions if re.fullmatch(name, it.source_name) and declaration in "".join(line(it))]
        return found

    def has_feature(self, state, call, _):
        caller = self.module.field_of(self.module.field_of(call.metadata["dbg"], "inlinedAt"), "scope")
        while not self.module.field_of(caller, "name"):
            caller = self.module.field_of(caller, "scope")
        return wrapped(Bool("has " + self.module.field_of(caller, "name").rstrip("1")))

    def witness(self, state, call, values):
        """What the monitor takes a symbol for is what the proof does."""
        index = values[0].term.as_long()
        state.ghosts[f"witness {index}"] = values[1]
        if region := state.pointer(values[1].term).region:
            state.assume(region.position())
        if index in self.meanings:
            state.require("the witness is right", values[1].term == self.meanings[index])

    def means(self, name, term):
        self.meanings[witness_index(name)] = z3.ZeroExt(64 - term.size(), term)

    def new_cells(self, state, shape, name, variable, poison=False, lent={}):
        parts = [lent.get(it, it) for it in listed(shape.points.get(name))] * len(shape.cells(name))
        for (_, size), part in zip(shape.cells(name), parts):
            term = variable(8 * size)
            yield pointing(state, part, term, poison) if part else Value.of(term, poison)

    def kernel(self, spec, case):
        records, call = {}, Call({}, {}, view=spec.view)
        owned = [part.original for it in spec.owns.values() for part in it.parts]
        for name, shape in spec.structs.items():
            records[name] = Record(0, shape, undefined(shape.size), name in spec.changes or name == spec.returned)
            region = Region(name, records[name], align=shape.align)
            region.anchor = region.anchor if shape.anchor is None else shape.anchor

        def enter(s):
            for it in self.tapes:
                it.enter(s)
            s.ghosts |= {it.name: Value.of(it.base if it in owned else it.initialized) for it in self.tapes}
            s.assume(And([it.position() for it in s.run.regions] + [a for it in self.tapes for a in it.facts()]))
            for part in self.borrowed.values():
                as_value(s, part)
            for name, shape in spec.structs.items():
                for field_ in shape.fields if name != spec.returned else ():
                    names = (f"{name}.{field_}[{it}]" for it in range(999))
                    cells = list(self.new_cells(s, shape, field_, lambda bits: BitVec(next(names), bits)))
                    if field_ in shape.fixed:
                        cells = [as_value(s, it) for it in listed(shape.fixed[field_])]
                    if (name, field_) in case:
                        cells = [Value.of(BitVecVal(case[name, field_], 8 * len(cells[0])))]
                    for (at, size), cell in zip(shape.cells(field_), cells, strict=True):
                        s.content(records[name], to_change=True)[at : at + size] = cell.bytes
            values = []
            for it in spec.function.parameters:
                given, variable = spec.parameters.get(it.value), BitVec(f"%{it.value}", it.type.bits)
                if it.value in records or z3.is_expr(given):
                    values.append(as_value(s, records.get(it.value, given)))
                elif given:
                    values.append(pointing(s, given, variable))
                else:
                    values.append(wrapped(BitVecVal(case[it.value], it.type.bits) if it.value in case else variable))
                call.arguments[it.value] = values[-1].term
            call.old, call.state = spec.snapshots(s, call.arguments, self.tapes), s
            s.enter(spec.function, values)
            s.assume(spec.given(call))
            symbols = {str(a): a == b for a, b in case.items() if z3.is_expr(a)}
            symbols |= {it: Bool(f"has {it}") for it in spec.function.features & FEATURES}
            return {f"always: {a}": b for a, b in (self.facts | symbols).items()} | spec.precondition(call)

        def postcondition(s):
            done = replace(call, new=spec.snapshots(s, call.arguments, self.tapes), result=s.result, state=s)
            others = [it for it in self.tapes if it not in (*spec.tapes, *owned)]
            facts = {f"{it.name} is not written": s[it] == it.initialized for it in others}
            for name, shape in spec.structs.items():
                for field_ in shape.fields if name in spec.changes else ():
                    pairs = zip(listed(done.old[name][field_]), listed(done.new[name][field_]))
                    is_kept = field_ in spec.changes[name] or And([a == b for a, b in pairs])
                    facts[f"{name}.{field_} is in order"] = And(done.new[name].is_set(field_), is_kept)
                for field_, terms in shape.fixed.items() if name == spec.returned else ():
                    pairs = zip(listed(terms), listed(done.new[name][field_]))
                    facts[f"{name}.{field_} is right"] = And([as_value(s, a).term == b for a, b in pairs])
            for at, it in members(spec.function.type):
                facts[f"result+{at} is defined"] = Not(formula(s.result[at : at + it.size].poison))
            return facts | spec.postcondition(done)

        contracts = self.always | {key: it for name in spec.uses for key, it in self.contracts[name].items()}
        parts = self.parts + list(records.values())
        options = spec.options | {"contracts": contracts | spec.options.get("contracts", {}), "features": FEATURES}
        options |= {"variables": spec.owns, "names_quotients": False}
        return Kernel(spec.name, spec.function, parts, [enter], spec.cuts(call), postcondition, **options)

    def specify(self, spec):
        assert spec.name not in self.contracts
        self.specs[spec.name] = spec
        self.contracts[spec.name] = {spec.function.name: lambda s, it, values: self.apply(spec, s, values)}

    def refine(self, name, precondition, postcondition, **changes):
        """One of `self.coarse`."""
        old, both = self.coarse[name], lambda a, b: lambda call: a(call) | b(call)
        changes |= {"precondition": both(old.precondition, precondition)}
        changes |= {"postcondition": both(old.postcondition, postcondition)}
        self.specify(replace(old, name=f"exact {name}", **changes))

    def apply(self, spec, s, values):
        pairs, put = {}, lambda term: substituted(term, pairs)
        require = lambda what, goal: s.require(f"precondition of {spec.name}: {what}", put(goal))
        s.run.require_features(s, spec.function.features)
        parameters = list(zip(spec.function.parameters, values, strict=True))
        arguments = {it.value: s.promised(value, it.type, it.attributes).term for it, value in parameters}
        call, lent = Call(arguments, spec.snapshots(s, arguments, self.tapes)), {}
        call.view = self.views.get(spec.name, lambda *_: spec.view)(s, call)
        for region, (base, end) in spec.borrows(call).items():
            pairs |= named((region.base, base), (region.end, end))
            part = lent[self.borrowed[region.name]] = s.pointer(base).part
            s.assume(part.region.position())
            if region.is_writable:
                frontier = s[part.original]
                call.old[region.name] = If(ULE(frontier, base), base, If(ULE(frontier, end), frontier, end))
                pairs |= named((region.floor, base), (region.initialized, call.old[region.name]))
        given = [it.term for name in spec.structs for cells in call.old[name].values.values() for it in cells]
        if pairs.keys() & set().union(*map(variables, given + list(arguments.values()))):
            raise NoProof(f"{spec.name} needs a region of its own")
        for own, part in lent.items():
            s.require(
                f"{own.name} is lent to {spec.name}", self.lends(s, part, own.original, put, put(own.original.base))
            )
            require(own.name, And(own.region.shape(), *self.facts.values()))
            require(f"{own.name} does not change", part not in [self.borrowed[it.name] for it in spec.tapes])
        for a, b in combinations([it.original for it in lent], 2):
            require(f"{a.name} is apart from {b.name}", are_apart(a, b))
        for it, value in parameters:
            given = spec.parameters.get(it.value)
            require(it.value, And(Not(formula(value.poison)), not z3.is_expr(given) or value.term == given))
        extent = lambda it: (s.pointer(arguments[it]).offset, s.pointer(arguments[it]).offset + spec.structs[it].size)
        for a, b in combinations(spec.structs, 2):
            if {a, b} & {*spec.changes, spec.returned} and s.pointer(arguments[a]).region is s.pointer(
                arguments[b]
            ).region:
                require(f"{a} is apart from {b}", extent(a)[1] <= extent(b)[0] or extent(b)[1] <= extent(a)[0])
        for name, shape in spec.structs.items():
            require(name, shape.anchor is None or arguments[name] == shape.anchor)
            s.require_alignment(s.pointer(arguments[name]), shape.align)
            for field_ in shape.fields if name != spec.returned else ():
                for pointer in call.old[name].pointers[field_]:
                    pointer.part.check(s, pointer.offset, shape.fields[field_][1], False)
                fixed = zip(listed(shape.fixed.get(field_, [])), listed(call.old[name][field_]))
                require(f"{name}.{field_}", And([as_value(s, a).term == b for a, b in fixed]))
                require(f"{name}.{field_} is set", call.old[name].is_set(field_))
        actual = lambda it: it if z3.is_expr(it) else call[it] if isinstance(it, str) else call.old[it[0]][it[1]]
        require("one of the cases", Or([And([actual(a) == b for a, b in case.items()]) for case in spec.cases]))
        for name, condition in spec.precondition(call).items():
            require(name, condition)
            s.assume(not name.startswith("congruence") or condition)
        for name, shape in spec.structs.items():
            for at in shape.padding if name in (*spec.changes, spec.returned) else ():
                s.store(s.point(s.moved(s.pointer(arguments[name]), at)), undefined(1), 1)
            for field_ in shape.fields if name == spec.returned else spec.changes.get(name, ()):
                poison = name == spec.returned and field_ not in shape.fixed and s.fresh("poison", 1) == 1
                cells = self.new_cells(s, shape, field_, lambda bits: s.fresh(field_, bits), poison, lent)
                cells = [as_value(s, it) for it in listed(shape.fixed[field_])] if field_ in shape.fixed else cells
                for pointer, cell in zip(call.old[name].pointers[field_], cells):
                    s.store(s.point(pointer), cell, 1)
        reached = {it.name: s.fresh(it.name, 64) for it in spec.tapes}
        for tape in spec.tapes:
            least = call.old[tape.name] if tape.only_grows else tape.floor
            s.assume(put(And(ULE(least, reached[tape.name]), ULE(reached[tape.name], tape.end))))
            if part := lent.get(self.borrowed[tape.name]):
                grows = And(ULE(put(tape.base), s[part.original]), ULT(s[part.original], reached[tape.name]))
                s.ghosts[part.original.name] = Value.of(If(grows, reached[tape.name], s[part.original]))
            else:
                s.ghosts[tape.name] = Value.of(reached[tape.name])
        call.result = undefined(spec.function.type.size)
        for at, it in members(spec.function.type):
            call.result.bytes[at : at + it.size] = wrapped(s.fresh("result", it.bits)).bytes
        call.new = spec.snapshots(s, arguments, self.tapes) | reached
        s.assume(put(And(*map(formula, spec.postcondition(call).values()))))
        return call.result

    def rely_on(self, name, site, kernels, points={}, chosen={}, functions=()):
        """The assembly in the function `name`, after which some registers point into parts.

        Some symbols are `chosen[name](state)`, which sees to it that `functions` fit the definitions of those that they
        replace."""
        contracts = [Contract(it, site, True, chosen) for it in kernels]
        for it in contracts if functions else ():
            it.instantiate(*functions)
        self.contracts[f"asm {name}"] = {f"asm {name}": partial(self.cross, contracts, points, chosen)}
        return f"asm {name}"

    def cross(self, contracts, points, chosen, s, it, values):
        code, isa = contracts[0].kernel.code, contracts[0].kernel.isa
        constraints = it.detail.value[1].split(",")
        operands = [(a[0], isa.PARTS.get(b, "-")[0]) for a, b in zip(constraints, code.operands, strict=True)]
        inputs = dict(zip([b for a, b in operands if a not in "=~"], values, strict=True))
        if symbol := inputs.pop("-", None):
            [static] = contracts[0].kernel.statics.values()
            s.require("the symbol is right", symbol.term == s[f"witness {witness_index(static.name + '.base')}"])
        chosen = {name: choose(s) for name, choose in chosen.items()}
        ways = [self.way_in(contract, way, s, inputs, chosen) for contract in contracts for way in contract.entries]
        ways = [way for way in ways if way]
        if len(ways) != 1:
            s.fail(f"precondition of {code.name}: one of the entries")
        [(contract, pairs, address)] = ways
        put = lambda term: substituted(term, pairs)
        outputs = [b for a, b in operands if a == "="]
        results = {isa.PARTS[name][0] for name in contract.kernel.results}
        result, after = undefined(it.type.size), {}
        for index, name in enumerate(outputs):
            at, type_ = it.type.member(index) if it.type.fields else (0, it.type)
            if name in results:
                value, part = Value.of(s.fresh(name, 64)), points.get(name)
                value = pointing(s, part, value.term) if part else value
                result.bytes[at : at + type_.size], after[name] = value[: type_.size].bytes, value.term
        pairs |= named(*((BitVec(f"actual.{it}", 64), after.get(it, s.fresh(it, 64))) for it in outputs))
        for variable, struct, at in contract.exits[0].steps:
            pairs |= named((variable, new := s.fresh(struct.name, variable.size())))
            if struct.initial.poison is False:
                s.store(address(struct, at), Value.of(new), 1)
        for tape in contract.tapes:
            own, reached = s.pointer(address(tape, 0).term).part.original, s.fresh(tape.name, 64)
            pairs |= named((BitVec(f"after.{tape.name}", 64), reached))
            s.assume(
                And(ULE(put(tape.initialized if own.only_grows else tape.floor), reached), ULE(reached, put(tape.end)))
            )
            s.ghosts[own.name] = Value.of(If(And(own.only_grows, UGT(s[own], reached)), s[own], reached))
        used = [variables(formula(it)) for way in contract.exits for it in way.conditions.values()]
        if missing := set().union(*used) - pairs.keys():
            raise NoProof(f"the postcondition of {code.name} is about {missing}")
        s.assume(Or([put(way.conditions["the exit"]) for way in contract.exits]))
        for way in contract.exits:
            s.assume(And([Implies(put(way.conditions["the exit"]), put(a)) for a in way.conditions.values()]))
        return result

    def way_in(self, contract, way, s, inputs, chosen):
        """Replacements for the symbols, if it is not plain that the registers do not fit."""
        kernel = contract.kernel
        pairs = named(*((BitVec(f"actual.{name}", 8 * len(it)), it.term) for name, it in inputs.items()))
        given = {name: s.ghosts.get(f"witness {witness_index(name)}") for name in contract.witnessed}
        wide = lambda term: z3.ZeroExt(64 - term.size(), term)
        given = {name: it.term if it else wide(contract.witnessed[name]) for name, it in given.items()} | chosen
        pairs |= named(*((BitVec(f"witness.{a}", 64), b) for a, b in given.items()))
        pairs |= named(*((BitVec(a, 64), b) for a, b in chosen.items()))
        put = lambda term: substituted(term, pairs)
        start = lambda region: z3.simplify(given.get(f"{region.name}.base", put(region.base)))
        address = lambda region, at: s.point(s.moved(s.pointer(start(region)), at))
        steps = [it for it in way.steps if not it[0].decl().name().endswith(".initialized")]
        while steps and len(steps[0]) == 2:
            pairs |= named((steps[0][0], put(steps.pop(0)[1])))
        if any(known(put(way.conditions[name])) is False for name in inputs):
            return None
        require = lambda what, goal: s.require(f"precondition of {kernel.name}: {what}", goal)
        require("the operands are defined", Not(formula(Value.join(inputs.values()).poison)))
        for variable, *source in steps:
            value = s.load(address(*source), variable.size() // 8, 1) if len(source) == 2 else Value.of(put(*source))
            require(f"{variable.decl().name()} is defined", Not(formula(value.poison)))
            pairs |= named((variable, value.term))
        for tape in contract.tapes:
            frontier, end = s[s.pointer(start(tape)).part.original], put(tape.end)
            frontier = z3.simplify(If(ULE(frontier, end), frontier, end))
            pairs |= named((tape.initialized, frontier), (BitVec(f"witness.{tape.name}.initialized", 64), frontier))
        for name, condition in way.conditions.items():
            require(name, put(condition))
        s.run.require_features(s, {kernel.isa.feature_of(a) for a in contract.run.instructions.values()} - {None})
        parts = {}
        for region in contract.regions:
            is_loaded = isinstance(region, memory.Struct) and region.initial.poison is False
            parts[region] = s.pointer(start(region)).part
            if not is_loaded:
                require(f"{region.name} is borrowed", self.lends(s, parts[region], region, put, start(region)))
        for a, b in combinations(contract.regions, 2):
            if parts[a] is parts[b] and (a.is_writable or b.is_writable):
                require(f"{a.name} is apart from {b.name}", put(are_apart(a, b)))
        return contract, pairs, address

    def lends(self, s, part, region, put, start):
        base, end = put(region.base), put(region.end)
        if not isinstance(part, Borrowed):
            is_plain = type(region) is memory.Hostile and z3.is_bv_value(size := put(region.size))
            return is_plain and Not(formula(s.load(Value.of(start), size.as_long(), 1).poison))
        own = part.original
        facts = [ULE(own.base, base), ULE(end, own.end), own.is_writable or not region.is_writable]
        if isinstance(region, memory.Table):
            row, at = s.fresh("row", 8 * region.row_size), s.fresh("address", 64)
            is_table = isinstance(own, memory.Table) and own.row_size == region.row_size
            facts += [
                is_table and And(own.base == base, Implies(own.invariant(row, at), put(region.invariant(row, at))))
            ]
        elif isinstance(region, memory.Tape):
            facts += [own.is_writable and ULE(own.floor, put(region.floor))]
        elif isinstance(region, memory.Struct):
            facts += [own.is_writable and UGE(base, s[own])]
        elif own.is_writable:
            facts += [ULE(end, s[own])]
        return And(facts)

    def functions(self):
        for spec in self.specs.values():
            for case in spec.cases:
                suffix = "".join(f"/{it}" for it in case.values())
                yield spec.name + suffix, lambda spec=spec, case=case: self.kernel(spec, case)
