"""What the functions share, and how their contracts work. All numbers have 64 bits."""

import re
from dataclasses import replace
from functools import partial, reduce
from itertools import accumulate, product
from operator import add, or_, sub
from types import SimpleNamespace

from z3 import Z3_OP_BADD, Z3_OP_BSUB, And, BitVec, BitVecVal, Bool, If, Implies, LShR, Not, Or, SignExt, ULE, ULT
from z3 import BoolVal, is_expr, simplify, substitute

from prover.ir.memory import Cells, ForAll, Hostile, Mixed, Part, Partial, Pointer, Region, Struct, Unknown
from prover.ir.memory import is_within
from prover.ir.semantics import undefined
from prover.ir.staged import resized
from prover.proved import serial
from prover.values import Value, formula

BITS, SPAN, BEHIND, RUNG = 17, 2688, 320, "len spacing log room_log used is_open".split()
number = lambda it: it if is_expr(it) else BitVecVal(it, 64)
wide, signed = lambda it: it if it.size() >= 64 else resized(it, 64), lambda it: SignExt(64 - it.size(), it)
least, most = lambda a, b: If(ULT(a, b), a, b), lambda a, b: If(ULT(a, b), b, a)
order = lambda *it: And([ULE(number(a), b) for a, b in zip(it, it[1:])])
up, down = lambda name: lambda s: ~s[name], lambda name: lambda s: s[name]
# Sizes of cells other than 4. What has none is only known to be initialized or not.
CELLS = dict.fromkeys("found_starts found_ends starts ends repeat_starts repeat_ends tags picked".split(), 2)
CELLS |= dict.fromkeys("last repeat_last next".split(), 2) | {"valid": 1, "attached_valid": 1}
CELLS |= dict.fromkeys("ranks levels links.match_len links.offset".split(), None)


def cells(size, cell, start=0, is_initialized=False, **options):
    part = Cells(start, size, cell, is_initialized, **options)
    part.bits = BITS
    return part


class Input(Hostile):
    """Two allocations in one: addresses in the older bytes are also computed from those in the prefix."""

    def __init__(self, end, older, older_len):
        super().__init__(0, end)
        self.older, self.older_len = older, older_len

    def holds(self, offset, size):
        is_older = And(ULE(offset - self.older, self.older_len), ULE(size, self.older_len - (offset - self.older)))
        return Or(And(ULE(offset, self.stop), ULE(size, self.stop - offset)), is_older, size == 0)

    def check(self, state, offset, size, is_store):
        state.establish("load is in the input", And(not is_store, self.holds(number(offset), number(size))))


class Growing(Hostile):
    """What is initialized so far."""

    def __init__(self, room, size, may_store):
        super().__init__(0, room, True)
        self.size, self.may_store = size, may_store

    def check(self, state, offset, size, is_store):
        holds = is_within(0, offset, size, self.size(state))
        state.establish(f"it is in {self.name}", And(holds, self.may_store) if is_store else holds)


class Constant(Hostile):
    """ASSUMED: unlike the input, it does not change."""

    def load(self, state, pointer, size, lane_size):
        return Value.of(BitVec(f"{self.name}[{size} at {serial(number(pointer.offset))}]", 8 * size))


class Ladder(Struct):
    exists = BoolVal(True)

    def settled(self, state, pointer):
        """It may have been null."""
        if isinstance(pointer.offset, int):
            return pointer
        state.require("there is a ladder", self.exists)
        return state.moved(replace(pointer, offset=substitute(pointer.offset, (self.exists, BoolVal(True)))), 0)

    def load(self, state, pointer, size, lane_size):
        return super().load(state, self.settled(state, pointer), size, lane_size)

    def store(self, state, pointer, value):
        state.require("the ladder stays initialized", Not(formula(value.poison)))
        super().store(state, self.settled(state, pointer), value.poisoned([False] * len(value)))

    def candidates(self, state, pointer, size):
        offsets = range(8 + (pointer.start - 8) % 24, 296, 24)
        state.require("a rung is accessed", Or([pointer.offset == it for it in offsets]))
        index = lambda rest, it: If(pointer.offset == it[1], BitVecVal(it[0], 4), rest)
        return offsets, reduce(index, enumerate(offsets), BitVecVal(0, 4))


class Nodes(Part):
    """The halves are arrays of their own."""

    def __init__(self, start, *halves):
        super().__init__(start, start + 32 * SPAN, True, "nodes")
        self.halves = halves

    def split(self, pointer, size):
        within = (pointer.start - self.start) % 32 * (size < 32)
        for at in range(within, within + size, 16):
            half = self.halves[at // 16]
            yield half, Pointer(
                half.region, simplify(number(pointer.offset) - self.start - within + at % 16), at % 16, 32
            )

    def load(self, state, pointer, size, lane_size):
        return Value.join(a.load(state, b, min(size, 16), lane_size) for a, b in self.split(pointer, size))

    def store(self, state, pointer, value):
        [(half, at)] = self.split(pointer, len(value))
        half.check(state, at.offset, len(value), True)
        half.store(state, at, value)


class Half(Cells):
    def __init__(self):
        super().__init__(0, 32 * SPAN, 16, None)

    def cells(self, state, offset, size):
        state.require("it is in this half", number(offset) & 31 == 0)
        return 1


class World:
    is_calling = False

    def __init__(self, module, namespace, side, parser=None):
        """`side` is the member of the union in `Work`."""
        self.module, self.namespace, self.offsets, self.parts = module, namespace, {}, {}
        self.end, self.start, self.older_len = (wide(BitVec(it, 32)) for it in ("end", "start", "older_len"))
        self.older, self.room = BitVec("older", 64), BitVec("room", 64)
        self.parser = BitVecVal(parser, 32) if parser else BitVec("parser", 32)
        self.has_other, self.may_store, self.log = Bool("attached"), Bool("may store"), wide(BitVec("log", 5))
        size, _, fields = module.layout("zstd::Work")
        fields = {a: b for a, b in fields.items() if a and a != "before_entries"}
        fields["entries"] = fields["entries"][0] - 32, 4 * SPAN + 32
        union = {a + "_" * (a == "own"): b for a, b in module.layout(f"zstd::{side}")[2].items()}
        if side == "Graph":
            del union["prices"]
            union |= module.layout("zstd::Prices")[2]
        self.side, self.union = side, union
        self.fronts = {
            "entries": 8,
            "starts": 16,
            "inside": 2,
            "before": 2,
            "cuts": 8,
            "path_ends": 8 * (side == "Links"),
        }
        real, end = [], 0
        for name, (at, len_) in sorted((union | fields).items(), key=lambda it: it[1]) + [("", (size, 0))]:
            if at > end:
                real.append(Partial(end, at, end, "padding"))
                real[-1].is_writable = False
            cell, end = CELLS.get(f"{side.lower()}.{name}", CELLS.get(name, 4)), at + len_
            if name == "nodes":
                halves = [Region(it, Half()).parts[0] for it in ("state", "found by node")]
                self.parts |= {it.name: it for it in halves}
                real.append(Nodes(at, *halves))
            elif name:
                self.parts[name] = cells(len_, cell, at, None, name=name) if cell else Partial(at, end, at, name)
                real.append(self.parts[name])
        self.work = Region("work", *real, align=64)
        self.work.slack = 8
        size, _, fields = module.layout("zstd::Ladder")
        del fields["rungs"]
        fields |= {f"{b}{it}": (8 + 24 * it + 4 * a, 4) for it in range(12) for a, b in enumerate(RUNG)}
        self.parts |= {it: Ladder(it, (size, 8, fields), is_writable=True) for it in ("own", "other")}
        self.parts["other"].exists = self.has_other
        size, _, fields = module.layout("zstd::Request")
        at = fields.pop("repeats")[0]
        self.parts["r"] = Struct(
            "r", (size, 8, fields | {f"repeat{it}": (at + 4 * it, 4) for it in range(3)}), {}, True
        )
        first = lambda name: lambda s: 4 << self.field(s, f"{name}.log0")
        others = {
            "input": Input(self.end, self.older, self.older_len),
            "own entries": Growing(1 << 40, first("own"), self.may_store),
            "other entries": Growing(1 << 40, first("other"), False),
            "table": Growing(1 << 40, lambda s: 4 << self.log, self.may_store),
            "found": Growing(12 * self.room, self.written, False),
            "hints": Constant(0, 12 * BitVec("r.hint_count", 64)),
            "counts": cells(1536, 4, 0, True),
            # Ghosts.
            "marks": cells(1 << 14, 2, 0, True),
            "runs": cells(256, 4, 0, True),
        }
        self.parts |= {a: Region(a, b, align=4 - 3 * (a == "input")).parts[0] for a, b in others.items()}
        at = self.anchor
        self.fixed = {"r.prefix": at("input"), "r.end": self.end, "r.start": self.start, "r.parser": self.parser}
        self.fixed |= {"r.older": at("input") + self.older, "r.older_len": self.older_len, "r.ladder": at("own")}
        self.fixed |= {"r.attached": If(self.has_other, at("other"), 0), "r.hints": at("hints")}
        self.fixed |= {"r.counts": at("counts"), "own.entries": at("own entries"), "other.entries": at("other entries")}

    def anchor(self, name):
        return simplify(self.parts[name].region.anchor + self.parts[name].start)

    def field(self, s, name):
        struct, _, field = name.partition(".")
        return wide(s.field(self.parts[struct], field))

    def written(self, s):
        return s.offset(self.field(s, "r.found"), self.parts["found"])

    def rungs(self, s, ladder, field):
        return [self.field(s, f"{ladder}.{field}{it}") for it in range(12)]

    def tables(self, s, ladder):
        """Where they start."""
        return list(accumulate((4 * (1 << it) for it in self.rungs(s, ladder, "room_log")[:11]), initial=number(0)))

    @staticmethod
    def is_rung(len_, log, room_log):
        return And(order(3, len_, 96), order(4, log, room_log, 26))

    def is_ladder(self, s, name, has_rungs=True):
        get = lambda it: self.field(s, f"{name}.{it}")
        facts = [order(1, get("count"), 11), order(20, get("index_bits"), 28)]
        if has_rungs:
            rungs = enumerate(zip(*(self.rungs(s, name, it) for it in ("len", "log", "room_log"))))
            facts += [order(3, get("len_min"), get("len0"), 8), get("spacing0") == 0]
            facts += [Implies(ULT(a, get("count")), self.is_rung(*b)) for a, b in rungs]
        return And(facts)

    def facts(self, s, searches, has_rungs=True):
        room, older = self.field(s, "r.room"), self.older_len
        facts = {
            "input": And(order(self.start + 9, self.end, 5 << 29), Or(older == 0, order(8, older, 1 << 30))),
            "distance": order(8, self.field(s, "r.max_distance"), (1 << 31) - 1),
            "own": self.is_ladder(s, "own", has_rungs),
        }
        if searches:
            facts["other"] = Implies(self.has_other, And(older != 0, self.is_ladder(s, "other")))
            facts["search"] = And(ULE(self.end - self.start, 1 << 17), ULE(self.parser, 6))
            facts["hints"] = ULT(self.field(s, "r.hint_count"), 1 << 50)
            facts["room"] = And(order(room, self.room, 1 << 50), self.written(s) == 12 * (self.room - room))
            facts["limits"] = And(
                order(19, self.field(s, "r.nice_len"), 247), order(3, self.field(s, "r.caution"), 128)
            )
        return {f"always: {a}": b for a, b in facts.items()}

    def reaches(self, distance, at):
        return And(ULT(distance, 1 << 31), ULE(distance, at + self.older_len))

    def part(self, s, array):
        """And the number of the first cell."""
        if isinstance(array, tuple):
            return array
        return self.parts.get(array) or s.slot(array), self.fronts.get(array, 0)

    @staticmethod
    def stride(part):
        return 32 if isinstance(part, Half) else part.cell_size

    def scaled(self, it, size):
        """Written like what the code computes."""
        if combine := {Z3_OP_BADD: add, Z3_OP_BSUB: sub}.get(it.decl().kind()):
            return reduce(combine, (self.scaled(a, size) for a in it.children()))
        offset, own, _ = self.offsets.get(it.get_id(), (0, 7, 0))
        return resized(it, BITS) * size if size % own else offset * (size // own)

    def number_at(self, offset, size):
        """The offset is a multiple of the size."""
        it = wide(LShR(offset, size.bit_length() - 1))
        self.offsets[it.get_id()] = resized(offset, BITS), size, it
        return it

    def place(self, s, pointer, array):
        """The number of the cell to which it points, and whether it is one."""
        part, first = self.part(s, array)
        offset = simplify(s.offset(pointer, part) - part.start)
        return self.number_at(offset, part.cell_size) - first, And(
            offset & part.cell_size - 1 == 0, ULT(offset, 1 << BITS)
        )

    def cell(self, s, array, it):
        part, first = self.part(s, array)
        return part.read(s, self.scaled(number(it) + first, self.stride(part)))

    def get(self, s, array, it=0, extend=wide):
        return extend(self.cell(s, array, it).term)

    def has(self, s, array, it=0, holds=lambda _: True, extend=wide):
        return And(Not(formula(self.cell(s, array, it).poison)), holds(self.get(s, array, it, extend)))

    def each(self, s, array, holds, name="", others=()):
        """Reading from `others` brings it up too."""
        if others:
            return reduce(or_, (self.each(s, it, holds, f"{name} {array}") for it in [array, *others * s.is_frozen]))
        part, first = self.part(s, array)
        size = self.stride(part)
        fact = lambda at: Implies(at & size - 1 == 0, holds(self.number_at(at, size) - first))
        return {part.name + name: ForAll(part, fact)}

    def all_(self, s, array, from_, to, holds=lambda *_: True, extend=wide, applies=True, name="", others=()):
        """Of the cells in the range, which are initialized."""
        if isinstance(part := self.part(s, array)[0], Partial):
            return {
                part.name + name: ForAll(part, lambda at: And(applies, at >= part.start + from_, at < part.start + to))
            }
        is_in = lambda it: And(applies, it >= from_, it < to)
        return self.each(
            s, array, lambda it: Implies(is_in(it), self.has(s, array, it, partial(holds, it), extend)), name, others
        )

    def relate(self, s, array, some, others):
        """It takes long to find out that this is needed."""
        for a, b in product(some, others):
            s.assume(Implies(a == b, self.get(s, array, a) == self.get(s, array, b)))

    def touch(self, array, *at):
        """A lemma that brings up what is known about cells."""
        return lambda s: {a: self.get(s, array, b(s)) == self.get(s, array, b(s)) for a, b in enumerate(at)}


class Ref:
    """To a struct of the caller. Attributes are the fields at the call."""

    def __init__(self, s, address, fields):
        self.address, self.fields = address, fields
        values = {it: self.value(s, it) for it in fields}
        self.is_defined = Not(formula(Value.join(values.values()).poison))
        vars(self).update({a: wide(b.term) if len(b) <= 8 else b.lanes(4) for a, b in values.items()})

    def address_of(self, s, field):
        return s.point(s.moved(s.pointer(self.address), self.fields[field][0]))

    def value(self, s, field):
        return s.load(self.address_of(s, field), self.fields[field][1], 1)

    def now(self, s):
        return Ref(s, self.address, self.fields)


class Step:
    side, searches = "Links", True
    # Arrays of the world, or arguments. Some with a function of `a` that returns to which cells that is limited.
    writes = {}
    # Arrays in which cells are only replaced by those for which `is_better()`.
    improves = ()
    # Like `r.room`, `ladder.next` or `argument.field`.
    sets = ()
    # Arguments that point to structs, by type or size, and fields of them that may be uninitialized.
    refs, blank = {}, ()
    # Arguments that point into arrays: the size of cells, and a function of `a` that returns the cells it needs.
    arrays = {}
    # More arguments, which callers note.
    ghosts = ()
    # Whether it changes tables that it is not given, and what only it changes.
    indexes, owns = False, ()
    # Arguments with 13 bits.
    small = ()
    # For which it is proved one by one.
    parsers = [None]
    # Whether it does not matter what is looked up in vectors.
    ignores_tables = False
    options = {}

    def __init__(self, world, function):
        self.w, self.function = world, function
        self.flags = [int(it) for it in re.findall(r"L(?:b|m|NS0_6ParserE)(\d+)E", function.name)]
        self.names = [it.value for it in function.parameters]
        self.has_rung = "rung" in self.names

    def pre(self, s, a):
        return {}

    def post(self, s, a, result):
        """`a.old` is the state at the call."""
        return {}

    def cuts(self, a):
        return []

    def proved(self, s, a, result):
        return self.post(s, a, result)

    def layout(self, name):
        kind = ({"c": "Chunk", "writer": "Writer", "rung": "Rung"} | self.refs).get(name)
        if isinstance(kind, int):
            return kind, kind, {"it": (0, kind)}
        if kind == "Chunk":
            names = [
                ("r", 8),
                ("w", 8),
                ("origin", 8),
                ("start", 8),
                ("far_count", 8),
                ("best", 4),
                ("second", 4),
                ("third", 4),
            ]
            return 52, 8, {a: (at, b) for (a, b), at in zip(names, accumulate((it[1] for it in names), initial=0))}
        if kind:
            size, _, fields = self.w.module.layout(f"{'zstd' if kind == 'Rung' else self.w.namespace}::{kind}")
            return (
                size,
                {"Rung": 4, "Walk": 32 if self.w.module.target == "x64" else 16}.get(kind, 8),
                {a: b for a, b in fields.items() if b[1]},
            )

    def fixed(self):
        w = self.w
        at = {"r": w.anchor("r"), "w": w.work.anchor, "l": w.work.anchor, "prices": w.work.anchor}
        at |= {"c.r": at["r"], "c.w": at["w"], "writer.r": at["r"], "writer.discarded": w.anchor("out")}
        return at | {"writer.first": w.anchor("found")}

    def arguments(self, s, values):
        w, a, fine = self.w, SimpleNamespace(old=s.copy(is_frozen=True), **{it: s[it] for it in self.ghosts}), []
        for name, value in zip(self.names, values):
            name, it = name.replace("this", self.refs.get("this", "")), value.term
            fine.append(Not(formula(value.poison)))
            if layout := self.layout(name):
                it = Ref(s, it, {a: b for a, b in layout[2].items() if f"{name}.{a}" not in self.blank})
                it.fields = layout[2]
                fine += [
                    it.is_defined,
                    *(vars(it)[b[len(name) + 1 :]] == c for b, c in self.fixed().items() if b.startswith(f"{name}.")),
                ]
            elif name in self.fixed():
                fine.append(it == self.fixed()[name])
            elif name == "ladder":
                it = s.pointer(it).region.name
                fine.append(value.term == w.anchor(it))
            elif name in self.arrays:
                part = s.pointer(it).part
                assert part.cell_size == self.arrays[name][0] and part not in map(
                    w.parts.get, self.writes.keys() - self.arrays.keys()
                )
                first, is_cell = w.place(s, it, (part, 0))
                it = part, first
                fine.append(is_cell)
            else:
                it = wide(it) if len(value) <= 8 else value.lanes(4)
            setattr(a, {"from": "from_", "all": "all_"}.get(name, name), it)
        for name, (size, extent) in self.arrays.items():
            (part, first), (from_, to) = getattr(a, name), extent(a)
            fine.append(order(first + from_, first + to, (part.stop - part.start) // size))
        assert len({getattr(a, it)[0] for it in self.arrays}) == len(self.arrays)
        a.are_fine = And(fine)
        return a

    def is_table(self, s, a):
        """And whether it may be changed."""
        w, region = self.w, s.pointer(a.table).region
        if region.name == "table":
            is_same = not self.has_rung or And(
                s.pointer(a.rung.address).region.name == "given rung", a.rung.log == w.log
            )
            return And(a.table == region.anchor, order(4, w.log, 26), is_same), w.may_store
        name = region.name.split()[0]
        is_it = lambda k, at: And(
            ULT(k, w.field(s, f"{name}.count")),
            a.rung.address == w.anchor(name) + 8 + 24 * k,
            a.table == region.anchor + at,
        )
        return (
            And(getattr(a, "ladder", name) == name, Or([is_it(*it) for it in enumerate(w.tables(s, name))])),
            region.parts[0].may_store,
        )

    def stores(self, a):
        """Whether it changes the table or ladder that it is given."""
        return a.stores == 1 if hasattr(a, "stores") else True

    def requires(self, s, a):
        w, facts = self.w, {"arguments": a.are_fine} | self.w.facts(s, self.searches, "table" not in self.names)
        facts["13 bits"] = And([ULT(vars(a).get(it, vars(a).get(f"{it}_")), 1 << 13) for it in self.small])
        facts["indexes"] = Implies(self.indexes, w.may_store)
        if hasattr(a, "c"):
            facts["origin"] = ULE(a.c.origin + BEHIND, w.end)
        if hasattr(a, "writer"):
            facts["anchor"] = order(w.start, a.writer.anchor, w.end)
        if hasattr(a, "table"):
            is_table, may_store = self.is_table(s, a)
            facts["table"] = And(is_table, Implies(self.stores(a), may_store))
        if self.has_rung:
            facts["rung"] = w.is_rung(a.rung.len, a.rung.log, a.rung.room_log)
        if hasattr(a, "ladder"):
            may_store = w.parts[f"{a.ladder} entries"].may_store
            facts["ladder"] = And(w.is_ladder(s, a.ladder, not self.has_rung), Implies(self.stores(a), may_store))
        return facts | self.pre(s, a)

    def ensures(self, s, a, result, post):
        facts = self.w.facts(s, self.searches, "table" not in self.names)
        if hasattr(a, "writer"):
            anchor, (old, new) = a.writer.now(s).anchor, (self.w.field(it, "r.repeat0") for it in (a.old, s))
            facts["anchor"] = order(a.writer.anchor, anchor, self.w.end)
            facts["repeat"] = Or(And(anchor == a.writer.anchor, old == new), ULT(new, 1 << 31))
        if hasattr(a, "ladder"):
            facts["ladder"] = self.w.is_ladder(s, a.ladder, not self.has_rung)
        return facts | post(s, a, result)

    def places(self, s, a):
        """Of what it sets."""
        for it in self.sets:
            struct, _, field = it.partition(".")
            struct = a.ladder if struct == "ladder" else struct
            if part := self.w.parts.get(struct):
                found = [(f"{struct}.{a}", *b) for a, b in part.fields.items() if re.fullmatch(field, a)]
                yield from ((name, s.point(Pointer(part.region, at, at)), size) for name, at, size in found)
            else:
                yield it, getattr(a, struct).address_of(s, field), getattr(a, struct).fields[field][1]

    def array(self, s, a, name):
        return getattr(a, name) if name in self.arrays else self.w.part(s, name)

    def any_value(self, s, name, size, variable):
        if name == "r.found":
            return s.point(Pointer(self.w.parts["found"].region, variable(name, 64), 0, 1))
        lanes = [variable(f"{name}{it}", 32) for it in range(size // 4)] if size > 8 else [variable(name, 8 * size)]
        return Value.join(Value.of(it, name in self.blank and Bool(f"{lanes[0]}.poison")) for it in lanes)

    def call(self, s, it, values):
        w, a, mixed = self.w, self.arguments(s, values), {}
        s.run.require_all(s, f"precondition of {self.function.source_name}", partial(self.requires, a=a))
        assert self.side == w.side or not self.writes.keys() - self.arrays.keys() & w.union.keys()
        w.is_calling = True
        for name, address, size in self.places(s, a):
            s.store(address, self.any_value(s, name, size, s.fresh), 1)
        w.is_calling = False
        for name, extent in self.writes.items():
            part, first = self.array(s, a, name)
            size = w.stride(part)
            from_, to = extent(a) if extent else (-first, (part.stop - part.start) // size - first)
            part.check(s, part.start + size * (first + from_), size * (to - from_), True)
            assert not hasattr(part, "is_improved")
            if extent:
                is_in = lambda at, size=size, low=first + from_, len_=to - from_: ULT(w.number_at(at, size) - low, len_)
                mixed[part] = is_in, s.content(part)
            s.memory[part] = Unknown(str(s.fresh(name, 1)), False if getattr(part, "is_initialized", None) else None)
        for name in self.improves:
            part, marks, chooser = w.parts[name], w.parts["marks"], s.copy(is_frozen=True)
            s.require(f"{name} may be changed", part.is_writable and not hasattr(part, "is_limited"))
            chooser.memory[marks] = Unknown(str(s.fresh("is new", 1)), False)
            mixed[part] = (lambda at: marks.read(chooser, at).term != 0), s.content(part)
            s.memory[part] = Unknown(str(s.fresh(name, 1)), None)
            s.run.assume_all(s, lambda s: w.each(s, name, lambda it: self.is_better(it, w.cell(s, name, it))))
        result = [s.fresh("result", min(64, it.type.bits or 64)) for _ in range((it.type.size + 7) // 8)]
        result = [resized(it, 8) if it.size() == 1 else it for it in result]
        renewed = {self.array(s, a, name)[0] for name in self.writes}
        ensures = partial(
            self.ensures, a=a, result=[*map(wide, result), None][0] if len(result) < 2 else result, post=self.post
        )
        assert all(it.part in renewed for it in ensures(s.copy(is_frozen=True)).values() if isinstance(it, ForAll))
        s.run.assume_all(s, ensures)
        s.memory |= {part: Mixed(is_new, s.memory[part], old) for part, (is_new, old) in mixed.items()}
        return Value.join(map(Value.of, result)) if result else None

    @staticmethod
    def is_better(at, cell):
        """For `first`, where the front takes what is thrown away."""
        return Or(ULT(at, 8), And(Not(formula(cell.poison)), cell.term >= 0))

    def given(self, s, name, size):
        w, variable = self.w, lambda name, bits: BitVec(f"given {name}", bits)
        special = self.fixed() | {"ladder": w.anchor("own"), "table": w.anchor("table"), "rung.log": resized(w.log)}
        special |= {it: resized(variable(it, 13), 8 * size) for it in self.small}
        special["c.origin"] = special["base"] = wide(variable("base", 32)) - BEHIND
        return Value.of(special[name]) if name in special else self.any_value(s, name, size, variable)

    def specification(self):
        w, a, values = self.w, SimpleNamespace(), []
        names = [it.replace("this", self.refs.get("this", "")) for it in self.names]
        refs = {it: Struct(f"given {it}", self.layout(it), is_writable=True) for it in names if self.layout(it)}
        views = {
            a: Region(f"given {a}", cells(4096 * b, b, 0, None), align=b).parts[0] for a, (b, _) in self.arrays.items()
        }
        allowed = {}

        def limit(part, ranges, only_stores=True):
            def check(s, offset, size, is_store, check=part.check):
                check(s, offset, size, is_store)
                if is_store or not only_stores:
                    s.require(
                        f"it is within limits in {part.name}", Or([is_within(a, offset, size, b) for a, b in ranges()])
                    )

            part.check, part.is_limited = check, True

        def cells_of(name, extent):
            part, first = self.array(None, a, name)
            return [[part.start + w.stride(part) * (first + it) for it in extent(a)]]

        for name in w.parts.keys() & views.keys():
            w.parts[name].is_writable = False
        for name, part in (w.parts | views).items():
            if isinstance(part, (Cells, Partial)):
                part.is_writable = name in self.writes or name in self.improves
            if name in views:
                limit(part, partial(cells_of, name, self.arrays[name][1]), False)
            if self.writes.get(name):
                limit(part, partial(cells_of, name, self.writes[name]))
        for part in [*refs.values(), *(w.parts[it] for it in ("r", "own", "other"))]:
            limit(part, lambda it=part.region: allowed.get((it, w.is_calling), []))
        for name in self.improves:
            part = w.parts[name]

            def store(s, pointer, value, store=part.store):
                first = LShR(pointer.offset - part.start, 2)
                s.require("it is better", And([self.is_better(first + a, b) for a, b in enumerate(value.split(4))]))
                store(s, pointer, value)

            part.store, part.is_improved = store, True
        if "table" in self.names:
            w.parts["own"].initial[8:296] = undefined(288).bytes
        if not self.searches:
            w.fixed |= dict.fromkeys(["r.counts", "r.hints", "r.attached", "r.found"], number(0))
        if "ladder" in self.names:
            w.fixed |= dict.fromkeys(["r.ladder", "r.attached"], number(0))

        def enter(s):
            s.ghosts |= {it: self.given(s, it, 8) for it in self.ghosts}
            for name, it in ({"r.found": self.given(s, "r.found", 8).term} | w.fixed).items():
                s.set_field(w.parts[name.partition(".")[0]], name.partition(".")[2], it)
            for name, part in refs.items():
                part.initial = undefined(part.stop).bytes
                s.memory[part] = list(part.initial)
                for field, (at, size) in part.fields.items():
                    s.memory[part][at : at + size] = self.given(s, f"{name}.{field}", size).bytes
            at = lambda part, offset=0: s.point(Pointer(part.region, offset, offset))
            values[:] = [
                (
                    at(refs[a])
                    if a in refs
                    else at(views[a], 8 * views[a].cell_size) if a in views else self.given(s, a, b.type.size)
                )
                for a, b in zip(names, self.function.parameters)
            ]
            vars(a).update(vars(self.arguments(s, values)))
            allowed.clear()
            for (name, address, size), is_calling in product(self.places(s, a), [True, False]):
                if is_calling or name in self.owns or not re.fullmatch(r"r\.(found|room)|\w+\.log\d*", name):
                    pointer = s.pointer(address.term)
                    ranges = allowed.setdefault((pointer.region, is_calling), [])
                    ranges += [
                        (b, pointer.offset + size) for b, c in [*ranges, 2 * [pointer.offset]] if c == pointer.offset
                    ]
            s.enter(self.function, values)
            facts = {
                "flags": And([ULE(b.term, 1) for a, b in zip(self.function.parameters, values) if a.type.bits == 1])
            }
            facts["addresses"] = And([w.parts[it].region.position() for it in ("other", "found")])
            return facts | self.requires(s.copy(is_frozen=True), a)

        def postcondition(s):
            result = s.result or Value.zero(8)
            new = Value.join([result, *(s.load(b, c, 1) for name, b, c in self.places(s, a) if name not in self.blank)])
            result = wide(result.term) if len(result) <= 8 else result.lanes(8)
            return {"defined": Not(formula(new.poison))} | self.ensures(s, a, result, self.proved)

        return [*refs.values(), *views.values(), *w.parts.values()], enter, self.cuts(a), postcondition
