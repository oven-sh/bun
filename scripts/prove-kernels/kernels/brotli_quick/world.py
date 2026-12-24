"""What the functions in `src/jsc/bindings/highway_brotli_quick.cpp` share."""

import re
from contextlib import suppress
from copy import copy
from dataclasses import replace
from functools import lru_cache, partial, reduce
from operator import add, sub
from types import SimpleNamespace

from z3 import And, BitVec, BitVecVal, Bool, If, Implies, LShR, Not, Or, SignExt, UGE, UGT, ULE, ULT
from z3 import RepeatBitVec, UDiv, Z3_OP_BADD, Z3_OP_BSUB, simplify

from prover.engine import Stuck
from prover.ir.build import clang_module
from prover.ir.memory import (
    Cells,
    ForAll,
    Hostile,
    Mixed,
    Moved,
    Part,
    Partial,
    Pointer,
    Region,
    Unknown,
    Written,
    word,
)
from prover.ir.semantics import bits_of, computed, picked, zeros_in_front
from prover.ir.staged import Stage, World, resized
from prover.values import Value, formula

from .. import highway

SOURCE = "src/jsc/bindings/highway_brotli_quick.cpp"
BITS, CHUNK, PATH, PATH_END, ROUNDS, WORD, NO_DISTANCE = 19, 4096, 2400, 2384, 704, 1 << 31, 575
MAX_ROOM, MAX_WORD_ADDRESS, MANY = 48000 + 8832 + 128, 121 << 11, 1 << 19
# Where the commands start in `codes`, and how many positions get picked at the most.
FIRST_COMMAND, PICKS = 2056, 2064
# How far in front of the chunk most matches end at the least, and from which length one stays whatever happens.
MARGIN, LONG = 288, 4416
# Offset, size, and that of a cell unless the content does not matter.
SCRATCH = {"valid": (0, 4288, 1), "starts": (4288, 8384, 2), "ends": (12672, 8384, 2), "distances": (21056, 16768, 4)}
SCRATCH |= {"list": (37824, 8384, 2), "first": (46208, 8384, 2), "previous": (54592, 8384, 2)}
SCRATCH |= {"choices": (37824, 8384, 1), "ranks": (46208, 8384, None), "listed": (120576, 8, 8)}
PATHS = [f"{a}.{b}" for a in ("path", "out") for b in ("starts", "ends", "distances")]
SCRATCH |= {a: (62976 + 9600 * b, 9600, 4) for b, a in enumerate(PATHS)}
for members in [
    {"sources": (17152, 4), "pairs": (16640, 8)},
    {"sources": (17152, 4), "found": (16896, 4), "equal_before": (16896, 4), "probes": (8448, 2), "reaches": (8448, 2)},
    dict.fromkeys(["at_start", "at_end", "cost", "base", "best"], (16768, 4)),
    {"seconds": (9600, 4), "equal": (9600, 4), "other": (9600, 4), "promising": (308, 0)},
    {"keys": (16768, 4), "results": (8256, 4), "around": (33024, 4), "stops": (8256, 4)},
    {"sources": (17152, 4)} | dict.fromkeys(["picks", "steps", "here", "there"], (8384, 4)),
    {"inserts": (9600, 4), "recent": (38400, 4)},
]:
    start = 120640
    for name, (size, cell) in members.items():
        SCRATCH[name], start = (start, size, cell), start + size
WRITING = {"by_context": (0, 32768, 2), "tallies": (32768, 8192, 4)}
WRITING |= {"command_codes": (40960, 5632, 8), "distance_codes": (46592, 4608, 8)}
USUAL = ("valid", "starts", "ends", "distances", "list", "first", "previous", *PATHS, "listed")
# Bytes for each literal there is room for, the size of a cell, and further bytes.
SYMBOLS = {"codes": (8, 8, 8 * FIRST_COMMAND), "literal_ends": (1, 2, 0), "literals": (4, 4, 0), "items": (2, 2, 0)}
NAMESPACES = ("N_AVX2", "N_SSSE3", "N_NEON_WITHOUT_AES")
TABLES = ("prepared", "landmarks", "seams", "tables0", "tables1", "tables2")
MARK, MATCH = ("commands", "literals", "covered"), ("start", "end", "distance")

least, most = lambda a, b: If(ULT(a, b), a, b), lambda a, b: If(UGT(a, b), a, b)
wide, number = lambda it: resized(it, 64), lambda it: BitVecVal(it, 32)
signed = lambda it, bits=32: SignExt(bits - it.size(), it)
up, down = lambda name: lambda s: ~s[name], lambda name: lambda s: s[name]
order = lambda *it: And([ULE(a, b) for a, b in zip(it, it[1:])])
symbol = lambda it: resized(it) & 0xFFFF
weight = lambda state: state.now_literals + 2 * state.now_commands
has_items = lambda state: state.flags & 16 != 0
two_items = lambda command: (FIRST_COMMAND + 2 * command) * 0x10001 - 1
log2 = lambda it: 31 - zeros_in_front(bits_of(it)[::-1])


class Gap(Part):
    def check(self, state, offset, size, is_store):
        state.fail("what is accessed is in view")


class Table(Hostile):
    """The ghost with its name tells how many bytes are initialized, and another one whether a special cell is fine."""

    bits = 64

    def __init__(self, bits, special=0, is_fine=lambda _: True):
        super().__init__(0, wide((4 << bits) + 128), True, 4)
        self.special, self.is_fine = wide((4 << bits) + 4 * special), is_fine

    def initialized(self, s):
        return lambda at: ULT(at, wide(s[self.name]))

    def load(self, s, pointer, size, lane_size):
        lanes, has_it = super().load(s, pointer, size, 4), s[f"special {self.name}"] != 0
        for it in range(self.cells(s, pointer.offset, size)):
            is_special = And(pointer.offset + 4 * it == self.special, has_it)
            s.require(f"{self.name} is initialized", Or(self.initialized(s)(pointer.offset + 4 * it + 3), is_special))
            s.assume(Implies(is_special, self.is_fine(lanes.lanes(4)[it])))
        return lanes

    def store(self, s, pointer, value):
        super().store(s, pointer, value)
        for it in range(self.cells(s, pointer.offset, len(value))):
            is_special = simplify(pointer.offset + 4 * it == self.special)
            s.require(f"the special cell of {self.name}", Implies(is_special, self.is_fine(value.lanes(4)[it])))

    def fill(self, s, offset, size, is_clean, source=None, cell=None):
        super().fill(s, offset, size, is_clean)
        is_special, ready = ULT(self.special - offset, size), s[self.name]
        s.require("whole cells", (word(offset) | size) & 3 == 0)
        s.require(f"the special cell of {self.name}", Implies(is_special, cell is not None and self.is_fine(cell)))
        s.ghosts[self.name] = Value.of(If(ULE(offset, wide(ready)), most(resized(offset + size), ready), ready))
        s.ghosts[f"special {self.name}"] = Value.of(If(is_special, 1, s[f"special {self.name}"]))

    def fill_with(self, s, offset, size, byte):
        self.fill(s, offset, size, lambda _: Not(formula(byte.poison)), cell=RepeatBitVec(4, byte.term))


class Output(Partial):
    """What is initialized stays so."""

    def store(self, s, pointer, value):
        s.require("the output is defined", Not(formula(value.poison)))
        super().store(s, pointer, value.poisoned([False] * len(value)))

    def fill(self, s, *what):
        Hostile.fill(self, s, *what)
        super().fill(s, *what)


def flattened(layout, size=4, names={}):
    """With a field for each element."""
    fields = {}
    for name, (at, all_) in layout[2].items():
        parts = names.get(name, range(all_ // size)) if all_ > 8 else [""]
        fields |= {f"{name}{b}": (at + size * a, size if all_ > 8 else all_) for a, b in enumerate(parts) if all_}
    return layout[0], 8, fields


class Memory(World):
    # Of the paths: where the chunk begins, the last command ends and the matches end at the most. Unless `mark` is
    # zero, the first match that gets there has `span` bytes or more.
    ghosts = (
        "chunk_start",
        "chunk_size",
        "covered",
        "top",
        "mark",
        "span",
        "bonus",
        "tree_count",
        *TABLES,
        *(f"special {it}" for it in TABLES),
    )

    def __init__(self, module, members):
        """`members` are in the scratch memory. The others are only talked about."""
        super().__init__()
        vars(self).update({it: BitVec(it, 32) for it in "room limit farthest space block_start".split()})
        self.tries_words, self.offsets = Bool("tries_words"), {}
        for name, (at, size, cell) in (SCRATCH | WRITING).items():
            at *= name in members
            self.parts[name] = Cells(at, size, cell, None, name=name) if cell else Partial(at, at + size, at, name)
        real = sorted((self.parts[it] for it in members), key=lambda it: it.start)
        ends = zip([0, *(it.stop for it in real)], [*(it.start for it in real), 3210 * 64])
        gaps = [Gap(a, b, False, "gap") for a, b in ends if a != b]
        assert all(it.start < it.stop for it in gaps)
        self.scratch = Region("scratch", *sorted(real + gaps, key=lambda it: it.start), align=64)
        for name in self.parts.keys() - {*members}:
            Region(f"hidden {name}", self.parts[name])
        layout = lambda it: module.layout(f"brotli_quick::{it}")
        names = {a: [f"_{it}" for it in b] for a, b in {"now": MARK, "settled": MARK, "held": MATCH}.items()}
        state = flattened(layout("State"), names=names | {"counts": ()})[2] | {"flags": (41, 1)}
        self.structs = {"settings": flattened(layout("Settings")), "input": flattened(layout("Input"))}
        self.structs |= {"memory": flattened(layout("Memory"), 8), "state": (128, 64, state)}
        self.structs["given"] = self.structs["settings"]
        self.state, self.parts["counts"] = super().struct("state"), Cells(128, 10752, 4, None, name="counts")
        Region("state", self.state, self.parts["counts"], align=64)
        for struct in ("settings", "input"):
            for field in self.structs[struct][2].keys() - {"bytes"}:
                setattr(self, field, BitVec(field, 64 if field == "base" else 32))
                self.fixed[f"{struct}.{field}"] = getattr(self, field)
        self.fixed |= {f"given.{it}": getattr(self, it) for it in self.structs["given"][2]}
        for it in ("grams0", "grams1", "grams2"):
            del self.fixed[f"settings.{it}"]
        others = {"landmarks": Table(self.landmark_bits), "seams": Table(self.seam_bits, 1, lambda it: ULE(it, 4))}
        others["prepared"] = Table(self.prepared_bits)
        for it in range(3):
            table = others[f"tables{it}"] = Table(self.array("table_bits")[it], 31, lambda it: it == 0)
            table.stop = If(ULT(it, self.table_count), table.stop, 0)
        others |= {a: Cells(0, b * MAX_ROOM + d, c, None) for a, (b, c, d) in SYMBOLS.items()}
        others["bytes"] = Hostile(0, wide(self.size))
        # From the byte in which it starts.
        others["output"] = Output(0, wide(self.space), 0)
        others |= {
            "dictionary": Hostile(0, 122784 + 40),
            "contexts": Hostile(0, 1024, invariant=lambda it: ULT(it, 64)),
        }
        for name, part in others.items():
            Region(name, part, align=64 if name in SYMBOLS else 4 if name in TABLES else 1)
            if name in SYMBOLS:
                part.region.high = SYMBOLS[name][0] * wide(self.room) + SYMBOLS[name][2]
                part.check = partial(in_room, part, part.check)
        cells = {"packed": (2, lambda it: Or(it & 31 == 0, ULE((it & 31) - 4, 20)))}
        cells |= dict.fromkeys(["transforms", "omit_last"], (1, lambda it: ULT(it, 121)))
        words = {a: Hostile(b, b + c, False, *cells.get(a, ()), name=a) for a, (b, c) in layout("Words")[2].items()}
        Region("words", *words.values(), Gap(148720, 148736, False, "gap"), align=32)
        self.parts |= others | {f"words.{a}": b for a, b in words.items()}
        for it in self.parts.values():
            it.bits = BITS if isinstance(it, Cells) else 64
        targets = {f"memory.{it}": it for it in self.structs["memory"][2]}
        targets |= {"memory.words": "words.first_four", "input.bytes": "bytes"}
        targets |= {"path": "path.starts", "out": "out.starts"}
        self.fixed |= dict.fromkeys([*targets, "scratch", "both"], number(0))
        self.targets = {a: self.parts[b] for a, b in (targets | {"bytes": "bytes", "chunk": "bytes"}).items()}
        self.targets |= dict.fromkeys(["scratch", "both"], self.scratch.parts[0])
        self.reach = If(self.dictionary_end != 0, WORD - 1, self.max_backward)

    def struct(self, name):
        return self.state if name == "state" else super().struct(name)

    def zero(self, part):
        return 32 if part is self.parts["literals"] else part.start

    def swapped(self):
        """With the paths the other way round."""
        other = copy(self)
        other.parts = self.parts | {a: self.parts[b] for a, b in zip(PATHS, PATHS[3:] + PATHS[:3])}
        other.targets = self.targets | {"path": self.targets["out"], "out": self.targets["path"]}
        return other

    def array(self, name):
        return [getattr(self, f"{name}{it}") for it in range(3)]

    def of_kind(self, name, state):
        a, b, c = self.array(name)
        return If(state.kind == 0, a, If(state.kind == 1, b, c))

    def symbols_for(self, distance, postfix):
        high = LShR(distance - 1 - self.direct_codes, postfix) + 4
        bits = log2(high) - 1
        return 16 + self.direct_codes + (2 * bits + LShR(high, bits) - 3 << postfix)

    def has_symbols_for(self, distance):
        """Like `Settings::reach_past_window()`."""
        kinds = zip(self.array("postfix_bits"), self.array("distance_symbols"))
        fits = [ULE(self.symbols_for(distance, a), b) for a, b in kinds]
        return And(ULT(distance - 1 - self.direct_codes, 0x7FFFFF00), *fits)

    def facts(self, a):
        below = lambda limit, *all_: And([ULE(it, limit) for it in all_])
        is_plain = below(0, *self.array("postfix_bits"), self.direct_codes)
        facts = {
            "input": And(ULT(self.size, WORD), below(self.size, self.origin), ULE(self.stream_offset, 1 << 30)),
            "tables": And(ULT(self.table_count - 1, 3), ULE(self.position_bits - 12, 18)),
            "bits": below(24, *self.array("table_bits"), self.landmark_bits, self.seam_bits),
            "prepared bits": ULE(self.prepared_bits, 26),
            "grams": And(ULE(self.grams0 - 3, 5), order(self.grams0, self.grams2, 24), order(3, self.grams1, 24)),
            "radius": Or(self.radius == 0, And(ULE(self.table_bits0, 20), UGE(self.max_backward, 1 << 13))),
            "hasty": If(
                self.shortcuts == 2,
                And(order(1, self.radius, 3), ULE(self.grams1, 8), is_plain),
                And(ULE(self.radius, 3), ULE(self.grams0, self.grams1)),
            ),
            "window": order(512, self.max_backward, (1 << 30) - 1),
            "codes": And(below(3, *self.array("postfix_bits")), ULE(self.direct_codes, 120)),
            "symbols": And(below(544, *self.array("distance_symbols")), below(11, *self.array("distance_symbol_bits"))),
            "trees": ULT(self.max_trees - 1, 8),
            "room": And(order(128, self.room, MAX_ROOM), self.room & 63 == 0),
        }
        if it := getattr(a, "settings", None):
            facts["adapted grams"] = And(ULE(it.grams0 - 3, 5), ULE(it.grams1 - 3, 21), ULE(it.grams2 - 3, 21))
        if it := getattr(a, "state", None):
            facts["state"] = And(below(1, it.is_binary, it.is_barren), ULE(it.kind, 2), ULE(it.leniency, 3))
        for name, it in self.fixed.items():
            argument, _, field = name.partition(".")
            if hasattr(a, argument):
                facts[name] = (getattr(getattr(a, argument), field) if field else getattr(a, argument)) == it
        return {f"always: {name}": it for name, it in facts.items()}

    def scaled(self, it, size):
        """Written like what the code computes."""
        if combine := {Z3_OP_BADD: add, Z3_OP_BSUB: sub}.get(it.decl().kind()):
            return reduce(combine, (self.scaled(a, size) for a in it.children()))
        offset, own, _ = self.offsets.get(it.get_id(), (0, 3, 0))
        return resized(it, BITS) * size if size % own else offset * (size // own)

    def part(self, s, name):
        """Local variables start with `%`."""
        return s.slot(name[1:]) if name[0] == "%" else self.parts[name]

    def cell(self, s, name, it):
        part, it = self.part(s, name), number(it) if isinstance(it, int) else it
        return part.read(s, self.scaled(it, part.cell_size) + (self.zero(part) - part.start))

    def get(self, s, name, it):
        term = self.cell(s, name, it).term
        return resized(term, max(32, term.size()))

    def has(self, s, name, it, holds=lambda _: True):
        return And(Not(formula(self.cell(s, name, it).poison)), holds(self.get(s, name, it)))

    def have(self, s, names, it):
        return And([self.has(s, name, it) for name in names.split()])

    def written(self, name, start, stop):
        part = self.parts[name]
        return {name: ForAll(part, lambda at: And(part.start + start <= at, at < part.start + stop))}

    def number_at(self, offset, size):
        it = resized(LShR(offset, size.bit_length() - 1))
        self.offsets[it.get_id()] = resized(offset, BITS), size, it
        return it

    def each(self, s, names, holds, title=""):
        """It comes up whichever of the arrays is read."""

        def fact(part):
            before = (self.zero(part) - part.start) // part.cell_size
            is_short = (part.stop - part.start) // part.cell_size == count
            limited = holds if is_short else lambda it: Implies(ULT(it, count), holds(it))
            return ForAll(part, lambda at: limited(self.number_at(at, part.cell_size) - before), by_lanes=True)

        parts = {it: self.part(s, it) for it in names.split()}
        count = min((it.stop - it.start) // it.cell_size for it in parts.values())
        return {a + title: fact(b) for a, b in list(parts.items())[: None if s.is_frozen else 1]}

    def all_(self, s, name, is_in, holds=lambda *_: True, title=""):
        """`is_in` may be a count."""
        is_in = is_in if callable(is_in) else lambda it, count=is_in: ULT(resized(it, count.size()), count)
        return self.each(s, name, lambda it: Implies(is_in(it), self.has(s, name, it, partial(holds, it))), title)

    def stopped(self, s, length):
        return self.all_(s, "valid", length + 128, lambda at, it: Or(ULT(at, length), it == 255))

    def is_sparse(self, state):
        return And(self.radius != 0, state.flags & 6 == 0)

    def prepared(self, a, state):
        return {"prepared": Or(state.is_prepared == 0, UGE(a.prepared, 4 << self.prepared_bits))}

    def tables(self, a, state):
        """`a` has the ghosts."""
        ghost, facts = vars(a), {}
        for it, bits in enumerate(self.array("table_bits")):
            is_ready = UGE(ghost[f"tables{it}"], 4 << least(state.table_bits, bits))
            facts[f"table {it}"] = Implies(ULT(it, self.table_count), And(is_ready, ghost[f"special tables{it}"] != 0))
        facts["whole"] = Or(self.radius == 0, UGE(a.tables0, (4 << self.table_bits0) + 128))
        facts["landmarks"] = UGE(a.landmarks, 4 << self.landmark_bits)
        has_seams = And(UGE(a.seams, (4 << self.seam_bits) + 64), ghost["special seams"] != 0)
        return facts | {"seams": Implies(state.flags & 8 != 0, has_seams), "size": order(12, state.table_bits, 25)}

    def can_be_copied(self, start, end, distance):
        """From the dictionary or from the stream."""
        middle = self.dictionary_end + distance
        return Or(ULE(end, middle), And(UGE(start, middle), ULE(distance, self.max_backward)))

    def is_before(self, distance, at):
        return And(ULE(distance, self.reach), ULE(distance, at - self.origin), ULE(self.origin, at))

    def is_copy(self, start, end, distance):
        return And(self.is_before(distance, start), self.can_be_copied(start, end, distance))

    def is_held(self, state):
        start, end, distance = state.held_start, state.held_end, state.held_distance
        is_in = order(state.now_covered, start, start + 2, end, WORD - 1)
        return Or(distance == 0, And(is_in, self.is_copy(start, end, distance)))

    def is_word(self, it):
        return And(UGE(it, WORD), ULE((LShR(it, 26) & 31) - 4, 20), ULT(it & (1 << 26) - 1, MAX_WORD_ADDRESS))

    def frame(self, a):
        """About the ghosts."""
        return {
            "frame": And(
                order(32, a.chunk_start, a.top, a.chunk_start + CHUNK + 48),
                order(80, self.size),
                ULE(a.top, self.size - 80),
            ),
            "covered": And(
                order(most(self.origin, self.dictionary_end), a.covered, a.top), ULE(self.origin, a.chunk_start)
            ),
            "mark": If(a.mark == 0, a.span == 0, And(order(a.covered + 1, a.mark, a.top), order(LONG, a.span, a.top))),
            "near": Or(a.mark == 0, UGT(a.mark + 256, a.chunk_start)),
        }

    def end_before(self, s, a, name, from_, it):
        return If(it == from_, a.covered, self.get(s, f"{name}.ends", it - 1))

    def matches(self, s, a, name, from_, to, early=None, is_split=False, has_words=False, also=lambda *_: True):
        """`early` is how many may end far in front of the chunk. If there are none, the long one comes first."""

        def holds(it):
            start, end, distance = (self.get(s, f"{name}.{part}", it) for part in ("starts", "ends", "distances"))
            before = self.end_before(s, a, name, from_, it)
            first = most(start, before)
            is_copy = And(self.is_before(distance, start), Implies(is_split, self.can_be_copied(start, end, distance)))
            is_long = And(ULE(first + a.span, end), distance > 0, self.can_be_copied(first, end, distance))
            facts = [
                order(a.covered, before, first, a.top),
                order(first + 2, end, a.top),
                also(it, start, end, distance),
            ]
            facts.append(Or(is_copy, And(has_words, self.is_word(distance))))
            facts.append(Implies(ULT(before, a.mark), If(UGE(end, a.mark), is_long, ULE(end + a.span, a.top))))
            if early == 0:
                facts.append(And(UGT(end + 256, a.chunk_start), UGE(end, a.mark)))
            elif early:
                facts.append(Or(UGE(end + MARGIN, a.chunk_start), ULT(it - from_, early)))
            return Implies(And(ULE(from_, it), ULT(it, to)), And(self.have(s, names, it), *facts))

        names = f"{name}.ends {name}.starts {name}.distances"
        return self.each(s, names, holds)

    def path(self, s, a, name, from_, to, *kind):
        """All of it."""
        facts = {"range": order(2, from_, to, PATH_END), "last": UGE(self.end_before(s, a, name, from_, to), a.mark)}
        return facts | self.matches(s, a, name, from_, to, *kind)

    def is_code(self, state, it):
        return Or(ULT(symbol(it), self.of_kind("distance_symbols", state)), symbol(it) == NO_DISTANCE)

    def pairs(self, s, is_in, is_command, is_distance, title=""):
        """`is_in` is for the number of the command."""
        number_ = lambda at: LShR(at - FIRST_COMMAND, 1)
        holds = lambda at, it: If(at & 1 == 0, is_command(number_(at), it), is_distance(number_(at), it))
        return self.all_(s, "codes", lambda at: is_in(number_(at)), holds, title)

    def coded(self, s, state, count, first=0):
        is_in, is_command = lambda it: And(ULE(first, it), ULT(it, count)), lambda _, it: ULT(symbol(it), 704)
        return self.pairs(s, is_in, is_command, lambda _, it: self.is_code(state, it))

    def is_item(self, it, commands, trees=1):
        return Or(ULT(it, 256 * trees), ULE(it - (FIRST_COMMAND - 1), 2 * commands))

    def itemized(self, s, count, *limits):
        return self.all_(s, "items", count, lambda _, it: self.is_item(it, *limits))

    def gathered(self, s, state, count, literals):
        def is_end(it, end):
            before, middle = If(it == 0, 0, self.get(s, "literal_ends", it - 1)), state.settled_literals
            is_last = And(Or(it + 1 != count, end == literals), Or(it + 1 != state.settled_commands, end == middle))
            is_aside = If(ULT(it, state.settled_commands), end <= middle, end >= middle)
            return And(order(before, end, literals), is_aside, is_last)

        return self.all_(s, "literal_ends", count, is_end) | self.all_(s, "literals", literals)

    def counted(self, s, state, before, after):
        """Whether each side is there, and a function of the index that returns the limit."""

        def holds(it):
            is_after, within = UGE(it, 1344) == (state.flags & 1 == 1), If(UGE(it, 1344), it - 1344, it)
            is_small = lambda count: Or(
                UGE(within, 1280), ULE(count, If(is_after, after[1](within), before[1](within)))
            )
            return Implies(If(is_after, after[0], before[0]), self.has(s, "counts", it, is_small))

        return self.each(s, "counts", holds)

    def tallied(self, s, state):
        now, settled = state.now_commands, state.settled_commands
        after = And(now != 0, Or(now != settled, state.is_ready == 0)), lambda _: now - settled
        return self.counted(s, state, (settled != 0, lambda _: settled), after)

    def symbols(self, s, state):
        """Of the commands so far."""
        now, settled = state.now_commands, state.settled_commands
        facts = {
            "commands so far": order(settled, now, LShR(self.room, 1) - 8),
            "literals so far": order(state.settled_literals, state.now_literals, self.room - 40),
            "none": And(Or(now != 0, state.now_literals == 0), Or(settled != 0, state.settled_literals == 0)),
            "all": Or(now != settled, state.now_literals == state.settled_literals),
            "weight so far": ULE(weight(state), self.room - 40),
            "one piece": Implies(has_items(state), settled == If(state.is_ready == 0, 0, now)),
        }
        facts |= self.coded(s, state, now) | provided(has_items(state), self.itemized(s, weight(state), now))
        facts |= provided(Not(has_items(state)), self.gathered(s, state, now, state.now_literals))
        return facts | self.tallied(s, state)

    def ahead(self, state):
        """Commands cover bytes."""
        is_same = (state.now_commands == state.settled_commands) == (state.now_covered == state.settled_covered)
        return And(ULE(state.settled_covered, state.now_covered), is_same)

    def begun(self, state):
        is_on = Or(state.settled_commands == 0, state.settled_covered != self.block_start)
        return And(ULE(self.block_start, state.settled_covered), is_on)

    def resting(self, s, a, state, at):
        """Between calls, when it has parsed up to `at`. `a` has the ghosts."""
        covered, end, holds = state.now_covered, state.held_end, state.held_distance != 0
        slack = If(And(state.is_ready != 0, state.settled_commands != 0), number(1), 0)
        is_short = And(
            ULE(covered, self.limit), ULE(weight(state) + (self.limit - covered), self.room - 128 + 2 * slack)
        )
        most_ = weight(state) + at + 80 - covered - If(holds, end - state.held_start - 4, 0)
        return self.symbols(s, state) | {
            "parsed": And(order(32, at, WORD - 1), ULE(self.limit, WORD), ULE(state.is_ready, 1)),
            "covered": And(self.ahead(state), ULE(covered, at + 80)),
            "held": And(self.is_held(state), Implies(holds, And(ULE(end, at + 48), UGT(end + 256, at)))),
            "room": Or(is_short, And(self.room == MAX_ROOM, ULE(most_, MAX_ROOM - 44 + 2 * slack))),
            "credit": Or(state.word_credit == 0, self.tries_words),
            "tables": Or(state.table_bits == 0, And(*self.tables(a, state).values())),
            **self.prepared(a, state),
        }

    def far_enough(self):
        """There are symbols for all distances."""
        by = self.farthest - self.max_backward
        words = And(ULE(self.first_word, by), ULE(MAX_WORD_ADDRESS - 1, by - self.first_word))
        is_enough = And(UGE(self.farthest, self.max_backward), ULE(self.dictionary_end, by))
        return {
            "farthest": is_enough,
            "words": Implies(self.tries_words, words),
            "has symbols": self.has_symbols_for(self.farthest),
        }


def in_room(part, check, s, at, size, is_store):
    check(s, at, size, is_store)
    s.require(f"there is room in {part.name}", part.region.holds(at, size))


def provided(condition, facts):
    each = lambda it: replace(
        it, holds=lambda at: (Implies if isinstance(it.part, Cells) else And)(condition, it.holds(at))
    )
    return {a: each(b) if isinstance(b, ForAll) else Implies(condition, b) for a, b in facts.items()}


def by_induction(s, first, last, holds):
    """Proves it for `last`, unless that comes before `first`."""
    it, other = s.fresh("number", 32), s.copy()
    other.require("start of the induction", Implies(ULE(first, last), holds(other, first)))
    other.require("induction", Implies(And(ULE(first, it), ULT(it, last), holds(other, it)), holds(other, it + 1)))
    s.assume(Implies(ULE(first, last), holds(s, last)))
    return {}


def local(size, cell_size):
    """For `options["variables"]`."""

    def parts():
        part = Cells(0, size, cell_size, False)
        part.bits = BITS
        return [part]

    return parts


class Step(Stage):
    # In the scratch memory, unless they are usual.
    members, writes = (), ()
    # Of the template.
    instances = 1
    # Arguments that may be negative, and those with 64 bits.
    negative, long = (), ()
    # Layouts of what arguments point at, and parts into which they point.
    structs, pointers = {}, {}

    def __init__(self, world, function):
        world = copy(world)
        world.structs = world.structs | self.structs
        world.fixed = {a: b for a, b in world.fixed.items() if a not in (*self.structs, *self.long)}
        world.targets = world.targets | {a: world.parts[b] for a, b in self.pointers.items()}
        super().__init__(world, function)
        self.w, self.lanes = world, 8 if "AVX2" in function.name else 4
        self.template = [int(it) for it in re.findall(r"(?<=[IE])L[bm](\d+)(?=E)", function.name)]
        self.changes = dict.fromkeys([*self.writes, *overlapping(self.writes)])

    def call(self, s, it, values):
        named = self.named(values)
        if "state" in named:
            s.require("it is the state", named["state"].term == self.w.state.region.anchor)
        if any(
            s.pointer(named[it].term).part is not self.targets[it]
            for it in named.keys() & {"path", "out"} - {*self.structs, *self.long}
        ):
            return Stage.call(type(self)(self.w.swapped(), self.function), s, it, values)
        return super().call(s, it, values)

    def number(self, s, name, value):
        if name in (*self.long, "input.base"):
            return value.term, Not(formula(value.poison))
        if name in self.negative:
            return resized(value.term), And(Not(formula(value.poison)), signed(resized(value.term), 64) == value.term)
        return super().number(s, name, value)

    def any_value(self, s, name, size, variable):
        if name in self.long:
            return Value.of(BitVec(f"{variable} in full", 64))
        if name in self.pointers:
            part = self.targets[name]
            return s.point(
                s.moved(Pointer(part.region, *[self.w.zero(part)] * 2), wide(self.w.fixed.get(name, variable)), 1)
            )
        return Value.of(signed(variable, 64)) if name in self.negative else super().any_value(s, name, size, variable)

    def state(self, s):
        """As it is now."""
        return self.struct(s.copy(is_frozen=True), "state", self.w.state.region.anchor)[0]

    def ghosts(self, s):
        return SimpleNamespace(**{it: s[it] for it in self.w.ghosts})

    def steps(self, s, size, *ends, name="i"):
        return {name: And(s[name] & size - 1 == 0, order(*ends))}

    def small(self, s, *names):
        return And([ULT(s[it], WORD) for it in names])


class Generic(Step):
    """For any arrays, which it sees through windows."""

    # By argument: the largest size, that of a cell, the alignment, and a function of `a` that returns the size.
    windows = {}

    def __init__(self, world, function):
        world, name = copy(world), type(self).__name__
        parts = {f"*{a}": Cells(0, b, c, None) for a, (b, c, *_) in self.windows.items()}
        for (a, part), (*_, align, _) in zip(parts.items(), self.windows.values()):
            part.bits = Region(f"{name} {a}", part, align=align) and BITS
        world.parts, world.fixed = world.parts | parts, world.fixed | dict.fromkeys(self.windows, number(0))
        self.pointers = self.pointers | {it: f"*{it}" for it in self.windows}
        super().__init__(world, function)

    def requires(self, s, a):
        return super().requires(s, a) | {f"size of {b}": ULE(d(a), c) for b, (c, *_, d) in self.windows.items()}

    def given(self, s, a):
        for name, (*_, size) in self.windows.items():
            part = self.targets[name]
            part.region.high, part.check = wide(size(a)), partial(in_room, part, partial(Cells.check, part))
        return {}

    def view(self, s, at, window):
        if isinstance(at.part, Cells):
            assert at.part.cell_size == window.cell_size
            return Moved(s.content(at.part), at.part.index(at.offset))
        rest, size = Value(s.content(at.part)[at.start :]), window.cell_size
        if isinstance(at.offset, int):
            look_up = lambda it: picked(UDiv(it, size), rest.split(size))
            return Written(Unknown("", True), BitVecVal(0, BITS), len(rest), look_up)
        s.require("the rest is initialized", And(at.offset >= at.start, Not(formula(rest.poison))))
        return Unknown(str(s.fresh("view", 1)), False)

    def call(self, s, it, values):
        names = [it[0][0] for it in self.parameters]
        real = {a: b for a, b in zip(names, values) if a in self.windows}
        values = [s.point(Pointer(self.targets[a].region, 0, 0)) if a in real else b for a, b in zip(names, values)]
        a, changed, places = self.arguments(s, values, self.this), {}, []
        for name, address in real.items():
            window, (*_, align, size), seen = self.targets[name], self.windows[name], None
            for way, term in s.either_way(address.term) or [(s, address.term)]:
                with suppress(Stuck):
                    at = way.locate(Value.of(term, address.poison), wide(size(a)), align, f"*{name}" in self.writes)
                    holds, view = And([b for a, b in way.facts.items() if a not in s.facts]), self.view(way, at, window)
                    seen = Mixed(lambda _, holds=holds: holds, view, seen) if seen else view
                    places.append(at.part)
            s.memory[window] = seen
            if f"*{name}" in self.writes:
                assert way is s and isinstance(at.part, Cells)
                changed[at] = window, resized(size(a), BITS)
        s.require("the arrays are apart", all(places.count(it.part) == 1 for it in changed))
        assert not {*places} & {self.w.parts[it] for it in self.changes}
        result = super().call(s, it, values)
        for at, (window, size) in changed.items():
            start = at.part.index(at.offset)
            is_in = lambda it, start=start, size=size: ULT(it - start, size)
            s.memory[at.part] = Mixed(is_in, Moved(s.memory[window], -start), s.content(at.part))
        s.end([self.targets[it] for it in real])
        return result


def overlapping(names):
    all_ = SCRATCH | WRITING
    overlap = lambda a, b: a[0] < b[0] + b[1] and b[0] < a[0] + a[1]
    return [b for a in all_.keys() & {*names} for b in all_ if overlap(all_[a], all_[b])]


def shrx(s, it, arguments):
    template, constraints = it.detail.value
    if not template:
        assert constraints.startswith(("=x,0,", "=*m,*m"))
        return arguments[0][: it.type.size]
    assert template == "shrx $2, $1, $0"
    return computed(lambda a, b: LShR(a, b & 63), arguments, 64)


@lru_cache(None)
def module_for(arch):
    return clang_module(arch, SOURCE)


def steps(kinds, world, module, namespace):
    """By symbol."""
    for kind in kinds:
        name = vars(kind).get("symbol", kind.__name__)
        name = f"{len(name)}{name}"
        found = sorted(filter(re.compile(rf"_ZN3bun\d+{namespace}L?{name}[IE]").match, module.bodies))
        assert len(found) == kind.instances, name
        yield from ((it, kind(world, module.function(it))) for it in found)


def kernel(kinds, arch, namespace, instance, case):
    """For the last one, which relies on the others."""
    module, members = module_for(arch), kinds[-1].members
    world = Memory(module, [*members, *{*USUAL} - {*overlapping(members)}])
    name, step = list(steps(kinds[-1:], world, module, namespace))[instance]
    contracts = {name: it.call for name, it in steps(kinds[:-1], world, module, namespace)}
    contracts |= {"asm operator()": shrx} | step.options.get("contracts", {})
    variables = {f"{step.function.source_name}.{a}": b for a, b in step.options.get("variables", {}).items()}
    options = {"masks_hide": True} | step.options | {"contracts": contracts, "variables": variables}
    return highway.kernel([module], name, *step.specification(case), **options)


def proofs(kinds):
    for (target, arch, _), namespace in zip(highway.TARGETS, NAMESPACES):
        for at, kind in enumerate(kinds, 1):
            for instance in range(kind.instances):
                for it, case in enumerate(kind.cases):
                    name = f"{kind.__name__}/{instance}{f'.{it}' * (len(kind.cases) > 1)}/{target}"
                    yield name, partial(kernel, kinds[:at], arch, namespace, instance, case)
