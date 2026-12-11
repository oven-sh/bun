"""`Searcher` in `src/highway/zstd_stages.rs`, and the stages of its kernels."""

import re
from functools import partial, reduce
from itertools import product, takewhile
from operator import add, or_, sub
from random import Random
from struct import pack
from types import SimpleNamespace

from z3 import And, BitVec, BitVecs, BitVecVal, Concat, If, Implies, LShR, Not, Or, UGE, UGT, ULE, ULT, URem, simplify
from z3 import Z3_OP_BADD, Z3_OP_BSUB

from prover.ir.assembly import Block
from prover.ir.engine import Cut, Loop, Note, NthLoop, Return
from prover.ir.memory import Cells, ForAll, Hostile, Partial, Pointer, Pointers, Region, Struct
from prover.ir.semantics import bits_of, zeros_in_front
from prover.ir.staged import Stage, World, given, resized
from prover.values import Value, formula, select

from . import highway
from .zstd_encoder import stages

END_MAX, ROOM, FEWER, SCRATCH_LEN = 4096 + 32, 4256, 1136, 21700
MATCHES_MAX = 1072
# The number of words, and the size of the cells.
LISTS = {
    "positions": (ROOM, 4),
    "distances": (ROOM, 4),
    "offsets": (ROOM, 4),
    "spans": (ROOM, 4),
    "chosen": (FEWER, 4),
    "chosen_offsets": (FEWER, 4),
    "symbols": (FEWER, 4),
    "ranks": (ROOM // 4, 1),
    "masks": (ROOM // 32 + 20, 1),
}
# So many bytes at the end of a list belong to the next one.
FRONT = 16

least = lambda a, b: If(ULT(a, b), a, b)
most = lambda a, b: If(UGT(a, b), a, b)
less = lambda a, b: If(UGT(a, b), a - b, 0)
low, high = lambda span: span & 0xFFFF, lambda span: LShR(span, 16)
wide = lambda it: resized(it, 64)
up = lambda name: lambda s: ~s[name]
one_if = lambda holds: If(holds, BitVecVal(1, 32), 0)


class Memory(World):
    # The ends of spans that get far, how many matches end in the chunk, how many positions are listed, and the least start of spans.
    ghosts = ("far", "farther", "within", "listed", "floor")

    def __init__(self, module, namespace, view, has_chunk=False, **numbers):
        super().__init__()
        base, limit, self.len = given("c.base"), given("c.limit"), BitVec("len", 32)
        self.first, self.index, self.max_distance, *self.logs = BitVecs("first index max_distance log0 log1", 32)
        vars(self).update(numbers)
        lists, self.offsets, at = {}, {}, 64 - FRONT
        for name, (words, cell_size) in (LISTS | {it: view[it] for it in view.keys() & LISTS.keys()}).items():
            lists[name], at = Cells(at, 4 * words, cell_size, None, name=name), at + 4 * words
        self.parts = {name: it for name, it in lists.items() if it.stop > it.start}
        skipped = wide(BitVec("skipped", 4)) * 4
        front, back = Partial(-skipped, 64 - FRONT, -skipped), Partial(at, 4 * SCRATCH_LEN - skipped, at)
        Region("lists", front, *self.parts.values(), back, align=64)
        size = lambda name: BitVec(f"{name}.size", 64)
        others = {
            "input": Hostile(-wide(base), wide(limit)) if has_chunk else Hostile(0, wide(self.len)),
            "table0": Hostile(0, size("table0"), True),
            "table1": Hostile(0, size("table1"), True),
            "literals": Partial(0, size("literals"), 0),
            "sequences": Partial(0, size("sequences"), 0),
            "counts": Hostile(0, 1024, True),
            "tally": Partial(0, 928, 0),
        } | {name: it() for name, it in view.items() if name not in LISTS}
        aligns = {"table0": 4, "table1": 4, "counts": 4, "scratch": 4, "tally": {"x64": 32, "arm64": 16}[module.target]}
        others = {name: Region(name, it, align=aligns.get(name, 1)).parts[0] for name, it in others.items()}
        self.parts |= {"scratch": front} | others
        for it in self.parts.values():
            it.bits = 16
        layout = lambda name: {a: b for a, b in module.layout(name)[2].items() if b[1]}
        effort = layout("zstd_stages::Effort").items()
        efforts = {f"{a}{it}": (b + 16 * it, c) for it in range(2) for a, (b, c) in effort}
        self.parts["efforts"] = Struct("efforts", (32, 2, efforts))
        self.parts["trend"] = Struct("trend", (24, 4, layout("zstd_stages::Trend")), is_writable=True)
        request, sink = layout("zstd_stages::Request"), layout("zstd_stages::Sink")
        words = lambda at, size, names: {it: (at + size * index, size) for index, it in enumerate(names.split())}
        request |= words(request.pop("tables")[0], 8, "table0 log0 table1 log1")
        sink |= words(sink.pop("repeats")[0], 4, "recent second third")
        self.structs = {"c": (48, 8, layout(f"{namespace}::Chunk")), "r": (72, 8, request), "sink": (64, 8, sink)}
        self.structs |= {"out": self.structs["sink"], "repeats": (12, 4, words(0, 4, "recent second third"))}
        targets = {"c.origin": "input", "c.scratch": "positions", "r.bytes": "input"}
        targets |= {it: it.rpartition(".")[2] for it in "r.table0 r.table1 r.scratch r.efforts counts tally trend".split()}
        targets |= {f"{a}.{b}": b for a in ("sink", "out") for b in "sequences literals counts trend".split()}
        self.targets = {name: self.parts[it] for name, it in targets.items()}
        self.fixed = {it: BitVecVal(0, 32) for it in targets if not it.endswith(("literals", "origin"))}
        if has_chunk:
            self.len, self.fixed["c.origin"] = base + limit, base
        self.fixed |= {"r.len": self.len, "r.index": self.index, "r.max_distance": self.max_distance}
        self.fixed |= {"r.log0": self.logs[0], "r.log1": self.logs[1], "max_distance": self.max_distance}

    def zero(self, part):
        return getattr(part, "floor", 0 if isinstance(part, Cells) else part.start)

    def room(self, name):
        return self.parts[name].region.high - self.zero(self.parts[name])

    def facts(self, a):
        rest, room = wide(self.len - self.first), self.room
        facts = {
            "len": And(UGE(self.len, 64), ULE(self.len, 1 << 24), ULE(self.index, (1 << 24) - self.len)),
            "reach": ULE(self.max_distance, 1 << 23),
            "first": And(ULE(self.first, self.len), ULE(rest, 1 << 17)),
            "output": And(room("literals") >= rest + 32, room("sequences") >= 12 * (LShR(rest, 2) + 32)),
            "room": And(room("input") == wide(self.len), room("scratch") >= 4 * SCRATCH_LEN),
            "tables": And([And(ULT(b - 2, 52), 4 << wide(b) <= room(f"table{a}")) for a, b in enumerate(self.logs)]),
        }
        for name, it in self.fixed.items():
            argument, _, field = name.partition(".")
            if hasattr(a, argument):
                facts[name] = (getattr(getattr(a, argument), field) if field else getattr(a, argument)) == it
        facts |= self.is_chunk(a.c) if hasattr(a, "c") else {}
        return {f"always: {name}": it for name, it in facts.items()}

    def is_chunk(self, c):
        return {
            "origin": And(
                c.origin == c.base, ULE(c.base, 1 << 24), ULE(c.limit, 1 << 24), c.base + c.limit == self.len
            ),
            "index": ULE(c.index, (1 << 24) - c.limit),
            "start": And(ULE(c.start, 32), Or(c.base == 0, c.start == 32), ULE(c.start, c.end)),
            "end": And(ULE(c.end, 32 + 256 * 128), ULE(c.end + 8, c.limit), UGE(c.limit, 41)),
        }

    def cell(self, s, name, number):
        part = self.parts[name]
        return part.read(s, self.scaled(number, part.cell_size) + FRONT)

    def scaled(self, number, size):
        """Written like what the code computes."""
        if combine := {Z3_OP_BADD: add, Z3_OP_BSUB: sub}.get(number.decl().kind()):
            return reduce(combine, (self.scaled(it, size) for it in number.children()))
        return self.offsets.get((number.get_id(), size), (resized(number, 16) * size,))[0]

    def number_at(self, offset, size):
        number = resized(LShR(offset, size // 2))
        self.offsets[number.get_id(), size] = resized(offset, 16), number
        return number

    def get(self, s, name, number):
        return resized(self.cell(s, name, number).term)

    def has(self, s, name, number, holds=lambda _: True):
        cell = self.cell(s, name, number)
        return And(Not(formula(cell.poison)), holds(resized(cell.term)))

    def each(self, s, name, holds):
        size = self.parts[name].cell_size
        return {name: ForAll(self.parts[name], lambda at: holds(self.number_at(at, size) - FRONT // size))}

    def all_(self, s, name, count, holds=lambda *_: True):
        """The first `count` are initialized, and `holds(number, value)`."""
        return self.each(s, name, lambda it: Implies(ULT(it, count), self.has(s, name, it, partial(holds, it))))

    def place(self, name, number, count):
        """For `Stage.changes`."""
        return wide(4 * number + FRONT) + self.parts[name].start, 4 * count

    def entry(self, s, pointer, name=None, step=1):
        """The number of the entry of a list at which it points, or at which it is for all lists, and whether it is one."""
        part = self.parts[name or "positions"]
        offset, size = s.offset(pointer, part) - (part.start + FRONT if name else 0), part.cell_size
        return self.number_at(offset, size), And(offset & (size * step - 1) == 0, ULT(offset, 1 << 16))


limit_of = lambda c: least(c.limit, 0xF000)
margin = lambda c, size: If(c.base == 0, BitVecVal(0, 32), size)
is_at_edge = lambda c: Or(c.base == 0, UGT(c.end + 80, c.limit))


class Step(Stage):
    def __init__(self, world, function):
        super().__init__(world, function)
        self.w, self.numbers = world, [int(it) for it in re.findall(r"L(?:[ijmb]|NS1_5ShareE)(\d+)E", function.name)]
        self.is_arm64 = function.module.target == "arm64"

    def picked(self, s, c, count, lowest):
        is_in = lambda _, it: And(UGE(it - c.index, margin(c, lowest)), ULT(it - c.index, c.end))
        return {"count": ULE(count, END_MAX)} | self.w.all_(s, "positions", count, is_in)

    def is_near(self, a, end):
        return Or(ULE(end, a.c.end + 72), end == a.far, end == a.farther)

    def is_entry(self, a, back, it):
        c = a.c
        if back == 16:
            return And(UGE(it, margin(c, 32)), ULT(it, c.end))
        is_known = And(ULE(high(it), limit_of(c)), Or(ULE(high(it), c.end + 72), high(it) == a.far))
        return And(UGE(low(it), margin(c, 8)), ULE(low(it), c.end + 48), ULE(low(it), c.limit), is_known)

    def is_span(self, a, span, offset):
        is_in = And(ULE(low(span), high(span)), ULE(high(span), limit_of(a.c)), ULT(offset - 1, a.c.base + low(span)))
        return And(is_in, UGE(low(span), a.floor), ULE(low(span), a.c.end + 48), self.is_near(a, high(span)))

    def is_chosen(self, a, number, it):
        is_within = ULT(number, a.within) == ULT(high(it), a.c.end)
        return And(UGE(low(it), a.floor), ULE(low(it), a.c.end + 48), self.is_near(a, high(it)), is_within)

    def matches(self, s, c, names, count, covered, also=lambda *_: True, last=None):
        w, (spans, offsets) = self.w, names
        last = high(w.get(s, spans, count - 1)) if last is None else last

        def is_match(number, span):
            before, end = If(number == 0, covered, high(w.get(s, spans, number - 1))), high(span)
            return And(
                ULE(end, limit_of(c)),
                UGE(end, low(span) + 4),
                UGE(end, before + 4),
                UGE(end, covered + 4 * number + 4),
                ULE(end + 4 * (count - 1 - number), last),
                also(number, span),
            )

        is_offset = lambda number, it: ULT(it - 1, c.base + low(w.get(s, spans, number)))
        facts = {"few": And(ULE(count, MATCHES_MAX), ULE(covered, 0xF000))}
        return facts | w.all_(s, spans, count, is_match) | w.all_(s, offsets, count, is_offset)

    def symbols(self, s, count):
        return self.w.all_(s, "symbols", count, lambda _, it: it & 0xC0C0C0 == 0x804000)

    def is_sink(self, s, sink):
        w, done = self.w, sink.anchor - self.w.first
        literals, sequences = w.parts["literals"], w.parts["sequences"]
        return {
            "sink": And(ULE(done, w.len - w.first), ULE(sink.literals, done), ULE(sink.sequence_count, LShR(done, 2))),
            "literals": ForAll(literals, lambda at: at < literals.floor + wide(sink.literals)),
            "sequences": ForAll(sequences, lambda at: at < sequences.floor + 12 * wide(sink.sequence_count)),
        }


CHOSEN, FOUND = ("chosen", "chosen_offsets"), ("spans", "offsets")


class Extend(Step):
    def pre(self, s, a):
        return {"at": And(ULE(a.at, a.limit), ULE(a.limit, a.c.limit)), "offset": ULE(a.offset, a.c.base + a.at)}

    def post(self, s, a, new, result):
        return {"end": And(ULE(a.at, result), ULE(result, a.limit))}

    def cuts(self, a):
        is_in = lambda s: {"at": And(ULE(wide(a.at), s["at"]), ULE(s["at"], wide(a.limit)))}
        return [Loop("at + 32 <= limit; at += 32)", is_in, up("at")), Loop("while (at < limit &&", is_in, up("at"))]


class Rank(Step):
    changes = {"ranks": None}

    def pre(self, s, a):
        return {"len": ULE(a.c.end - 25, END_MAX - 25)}

    def post(self, s, a, new, result):
        return self.w.all_(s, "ranks", a.c.end + 71)

    def cuts(self, a):
        ranked = lambda s: {"at": ULE(s["at"], ROOM)} | self.w.all_(s, "ranks", resized(s["at"]))
        return [Loop("at < last; at += 32)", ranked, up("at"))]


def put(s, lanes):
    """What `kept` makes of them, and whether that is defined."""
    kept = s.value("kept")
    if len(kept) == 32:
        return [select(it & 7, lanes) for it in kept.lanes(4)], True
    indices, low_count = kept[:32].lanes(4), resized(kept[32:40].term)
    halves = [[select(LShR(it, 2) & 3, lanes[at : at + 4]) for it in indices[at : at + 4]] for at in (0, 4)]
    is_whole = And([it == 0x03020100 + (it & 12) * 0x01010101 for it in indices])
    lanes = [If(ULT(at, low_count), halves[0][at % 4], select(at - low_count & 3, halves[1])) for at in range(8)]
    return lanes, And(is_whole, ULE(kept[32:40].term, 4), ULE(s["kept_count"] - kept[32:40].term, 4))


class Pick(Step):
    changes = {"positions": None}
    options = {"dead": ["next < kRadius; next++)", "left = Min(left,"]}

    def pre(self, s, a):
        return {"len": ULE(a.c.end, END_MAX), "later": ULE(a.later + 1, 3)} | self.w.all_(s, "ranks", a.c.end + 71)

    def post(self, s, a, new, result):
        return self.picked(s, a.c, result, 32)

    def cuts(self, a):
        w, [radius] = self.w, self.numbers
        width = radius + 1 if self.is_arm64 else 4 if radius >= 3 else 2

        def position(s):
            at, is_rank = w.entry(s, "at", "ranks")
            return at + (radius - a.later), is_rank

        pending = lambda s: put(s, [it - a.c.index for it in s.lanes("pending", 4)])

        def listed(s):
            (to, is_entry), c = w.entry(s, "to", "positions"), a.c
            is_inside = lambda number, it: ULT(it, c.end) == ULT(number, s["inside"])
            holds = lambda number, it: And(UGE(it - c.index, margin(c, 32)), is_inside(number, it - c.index))
            return {"to": And(is_entry, ULE(to, END_MAX))} | w.all_(s, "positions", to, holds)

        def added(s):
            """All that is in front of `edge`."""
            c, to, edge, kept, (lanes, is_fine) = (
                a.c,
                w.entry(s, "to", "positions")[0],
                s["edge"],
                s["kept_count"],
                pending(s),
            )
            waiting = enumerate(zip(s.lanes("waiting_numbers", 4), s.lanes("waiting", 4)))
            is_in = lambda it, start, size: And(UGE(it, c.start), ULT(it, edge), ULT(it - start, size))
            return {
                "count": And(ULE(kept, 8), ULE(edge, ROOM), ULE(2 * (to + resized(kept)), edge)),
                "waiting": And(
                    [Or(a >= 0, is_in(b - c.index, edge + width * (it - 8), width)) for it, (a, b) in waiting]
                ),
                "kept": is_fine,
                "pending": And([Or(ULE(kept, a), is_in(b, edge - 16 * width, 8 * width)) for a, b in enumerate(lanes)]),
                "sorted": And([Or(ULE(kept, it + 1), ULT(lanes[it], lanes[it + 1])) for it in range(7)]),
                "inside": And(ULE(s["inside"], to), Or(s["inside"] == to, UGE(edge, c.end + 16 * width))),
            } | listed(s)

        def picking(s):
            at, is_rank = position(s)
            return {
                "at": And(s["edge"] == at, is_rank, UGE(at, s["first"]), ULT(at, most(a.c.end, 4) + 32)),
                "before": And([it == a.c.index + at - 1 for it in s.lanes("before", 4)]),
                "ties": And([ULE(it, int(lane % width == 0)) for lane, it in enumerate(s.lanes("ties", 1))]),
            } | added(s)

        def add(s):
            inside = [And(UGT(s["kept_count"], at), ULT(it, a.c.end)) for at, it in enumerate(pending(s)[0])]
            return {"edge": s["edge"] + 8 * width, "inside": s["inside"] + sum(map(one_if, inside))}

        late = width * (radius > 1)

        def winners(s):
            """Whether a lane has one, its number, and its position."""
            start = position(s)[0] - late - 16 * width
            for lane, it in enumerate(s.lanes("numbers", 1)):
                yield s["mask"] >> lane & 1 == 1, it - width * lane, start + resized(it)

        def in_lanes(s):
            (at, is_rank), (to, is_entry), falls = position(s), w.entry(s, "to", "positions"), s.lanes("last_falls", 1)[15]
            is_first, done = And(s["mask"] == 0, to == 0, falls == 0), at - s["first"]
            facts = {
                "at": And(is_rank, is_entry, UGE(at, s["first"]), ULT(at, most(a.c.end, 4) + late + 16 * width)),
                "before": And([it == a.c.index + at - late - 16 * width for it in s.lanes("before", 4)]),
                "to": If(done == 0, is_first, And(UGE(done, 16 * width), ULE(2 * to + 32, done))),
                "falls": Or(falls << radius >> radius == 0, falls << radius >> radius == -1),
                "winners": And(
                    ULT(s["mask"], 1 << 16), *(Implies(a_, And(ULT(b, width), c >= a.c.start)) for a_, b, c in winners(s))
                ),
            }
            return facts | self.picked(s, a.c, to, 32)

        def will_be_inside(s):
            inside = sum(one_if(And(it, ULT(at, a.c.end))) for it, _, at in winners(s))
            return {"inside": w.entry(s, "to", "positions")[0] + inside}

        dropping = Loop("while (to != list &&", listed, lambda s: s.offset("to", w.parts["ranks"]))
        if self.is_arm64:
            vectors = dict.fromkeys(["numbers", "last_falls", "last"], 1)
            return [
                Loop("at += kStep, before", in_lanes, self.onward, forget=vectors, defined=vectors, note=will_be_inside),
                dropping,
            ]
        vectors = {"waiting": 4, "waiting_numbers": 4, "pending": 4}
        return [
            Note("Kept kept(0);", note=lambda s: {"edge": s["first"], "inside": BitVecVal(0, 32)}),
            Loop("before += 32, ahead += 32)", picking, self.onward, defined=vectors),
            Note("kept.Put(to, pending);", note=add),
            Return("const auto add =", added, forget=vectors | {"to": 8, "inside": 4}, defined=vectors),
            dropping,
        ]


class PickAny(Step):
    changes = {"positions": None}
    cases = [{"step": it} for it in (1, 8, 16, 32, 64, 128)]

    def pre(self, s, a):
        return {"len": ULE(a.c.end - a.c.start, If(a.step == 1, 4096, 256 * a.step))}

    def post(self, s, a, new, result):
        return {"thin": Or(a.step == 1, ULE(result, 256))} | self.picked(s, a.c, result, 32)

    def cuts(self, a):
        def picking(s):
            c, done = a.c, resized(s["i"])
            firsts = [it == c.index + c.start + (done + at) * a.step for at, it in enumerate(s.lanes("firsts", 4))]
            facts = {"i": And(s["i"] & 7 == 0, ULT(s["i"], s["count"] + 8)), "firsts": And(firsts)}
            return facts | self.picked(s, c, least(done, resized(s["count"])), 32)

        return [Loop("i < count; i += 8, firsts += 8u * step", picking, up("i"))]


class ExchangeLong(Step):
    changes = dict.fromkeys(["distances", "table0"])

    def pre(self, s, a):
        return self.picked(s, a.c, a.count, 0)

    def post(self, s, a, new, result):
        return self.w.all_(s, "distances", a.count)

    def cuts(self, a):
        def exchanging(ahead, s):
            at, is_entry = self.w.entry(s, "at")
            return {"at": And(is_entry, ULE(at + ahead, a.count))} | self.w.all_(s, "distances", at)

        ahead = partial(exchanging, 8 if self.is_arm64 else 6)
        return [
            Loop("(at = Opaque(at + kAhead)) <= last;)", ahead, self.onward, defined=["hashes"]),
            Loop("for (; at != end; at++)", partial(exchanging, 0), self.onward),
        ]


class ExchangeShort(ExchangeLong):
    changes = dict.fromkeys(["distances", "table1"])
    cases = [{"len": it} for it in range(4, 9)]
    options = {"dead": ["len == 4 ?", "len < 6 ?"]}


Step.onward = lambda self, s: ~s.offset("at", self.w.parts["ranks"])


class Filter(Step):
    changes = dict.fromkeys(["positions", "distances", "offsets"])

    def pre(self, s, a):
        is_entry = lambda _, it: self.is_entry(a, self.numbers[0], it - a.c.index)
        facts = {"count": ULE(a.count, END_MAX)}
        return facts | self.w.all_(s, "positions", a.count, is_entry) | self.w.all_(s, "distances", a.count)

    def candidates(self, s, a, count):
        w, back = self.w, self.numbers[0]
        lowest = If(is_at_edge(a.c), BitVecVal(0, 32), back) - a.c.base
        return w.all_(s, "offsets", count, lambda at, it: And(it >= lowest, it < low(w.get(s, "positions", at))))

    def filtered(self, s, a, count):
        entries = self.w.all_(s, "positions", count, lambda _, it: self.is_entry(a, self.numbers[0], it))
        return {"count": ULE(count, END_MAX)} | entries | self.candidates(s, a, count)

    def post(self, s, a, new, result):
        return {"fewer": ULE(result, a.count)} | self.filtered(s, a, result)

    def cuts(self, a):
        def filtering(s):
            w, is_entry = self.w, partial(self.is_entry, a, self.numbers[0])
            (at, is_at), (to, is_to) = w.entry(s, "at", step=8), w.entry(s, "to")
            holds = lambda it: And(
                Implies(ULT(it, to), w.has(s, "positions", it, is_entry)),
                Implies(
                    And(UGE(it, at), ULT(it, a.count)), w.has(s, "positions", it, lambda it: is_entry(it - a.c.index))
                ),
            )
            facts = {"at": And(is_at, ULT(at, a.count + 8)), "to": And(is_to, ULE(to, at), ULE(to, a.count))}
            return facts | w.each(s, "positions", holds) | self.candidates(s, a, to)

        return [Loop("at < end; at = Opaque(at + 8))", filtering, self.onward)]


class Compare(Filter):
    changes = {"spans": None}

    @property
    def options(self):
        return {"dead": ["at; at -= 16)", "rest = Blend("] * (self.numbers[0] == 8)}

    def pre(self, s, a):
        return {"edge": Or(bool(self.numbers[1]), Not(is_at_edge(a.c)))} | self.filtered(s, a, a.count)

    def compared(self, s, a, count):
        w, back = self.w, self.numbers[0]

        def fits(number, it):
            position, candidate = low(w.get(s, "positions", number)), w.get(s, "offsets", number)
            is_behind_start = ULE(least(low(it), back), a.c.base + candidate)
            return And(is_behind_start, ULE(position + least(high(it), 3 * back), a.c.limit))

        return w.all_(s, "spans", count, fits)

    def post(self, s, a, new, result):
        return self.compared(s, a, a.count)

    def cuts(self, a):
        def comparing(s):
            at, is_entry = self.w.entry(s, "at", step=2 - self.is_arm64)
            return {"at": And(is_entry, ULE(at, a.count))} | self.compared(s, a, at)

        def one_by_one(s):
            at, start, first = s["at"], s["from"], If(s["first"] > s["from"], s["first"], s["from"])
            is_in = And(at >= first, at <= wide(a.c.limit), at - start <= 4 * self.numbers[0])
            facts = {"at": is_in, "same": And(s["same"] << 64 - (first - start) == 0, LShR(s["same"], at - start) == 0)}
            return facts | self.compared(s, a, self.w.entry(s, "operator().at")[0])

        edge = [Loop("for (ptrdiff_t at = std::max(from, first);", one_by_one, lambda s: s["from"] - s["at"] - 1)]
        return [Loop("for (uint32_t* end = at + count", comparing, self.onward), *edge * self.numbers[1]]


class Span(Compare):
    changes = dict.fromkeys(["positions", "offsets", "spans"])

    def __init__(self, world, function):
        super().__init__(world, function)
        self.sets = ("floor", "farther", "far")[: 2 + (self.numbers == [16])]

    def pre(self, s, a):
        return self.filtered(s, a, a.count) | self.compared(s, a, a.count)

    def spanned(self, s, a, count):
        w = self.w
        is_span = lambda at, it: If(ULT(at, count), self.is_span(a, it, w.get(s, "offsets", at)), it == 0)
        return w.all_(s, "spans", count + 24, is_span) | w.all_(s, "offsets", count + 24)

    def post(self, s, a, new, result):
        is_long = self.numbers == [16]
        ghosts = And(new.floor == margin(a.c, 16 * is_long), Implies(is_long, new.far == new.farther))
        return {"ghosts": ghosts} | self.spanned(s, new, a.count)

    def cuts(self, a):
        w, ghosts = self.w, lambda s: dict.fromkeys(self.sets[1:], resized(s["covered"]))
        ghosts_at_first = lambda s: {"floor": margin(a.c, 16 * (self.numbers == [16]))}

        def spanning(s):
            at, is_entry = w.entry(s, "at", step=8)
            done = self.spanned(s, type(a)(**vars(a) | ghosts(s) | ghosts_at_first(s)), a.count)
            facts = {"at": And(is_entry, ULT(at, a.count + 8)), "covered": ULE(s["covered"], wide(limit_of(a.c)))}
            facts["ghosts"] = And([s[name] == it for name, it in ghosts(s).items()])
            for name, to_do in (self.compared(s, a, a.count) | self.candidates(s, a, a.count)).items():
                is_due = lambda it: ULT(resized(LShR(it, 2)) - FRONT // 4 - at, less(a.count, at))
                facts[name] = ForAll(
                    to_do.part, lambda it, a=to_do, b=done[name]: If(is_due(it), a.holds(it), b.holds(it))
                )
            return facts

        def in_group(s, done):
            (at, _), (group, _) = w.entry(s, "at"), w.entry(s, "group")
            return {
                "go_on": And(
                    wide(at - group) == done, ULE(done, 64), LShR(s["go_on"], wide(least(at, a.count) - group)) == 0
                )
            }

        return [
            Note("size_t covered = 0;", note=ghosts_at_first),
            Loop("*end = at + count; at < end;)", spanning, self.onward),
            Loop("shift < 64 && at < end;", lambda s: spanning(s) | in_group(s, s["shift"]), up("shift")),
            Loop(
                "for (; go_on && covered <= far;",
                lambda s: spanning(s) | in_group(s, wide(w.entry(s, "at")[0] - w.entry(s, "group")[0])),
                lambda s: s["go_on"],
            ),
            Note("for (uint32_t *at = c.scratch, *end", note=ghosts),
            Note("entry[kSpans] = start | covered << 16;", note=ghosts),
        ]


class Choose(Span):
    changes = dict.fromkeys(["positions", "distances", *CHOSEN])

    def __init__(self, world, function):
        super().__init__(world, function)
        self.sets = ("within",)

    @property
    def options(self):
        if self.is_arm64:
            return {}
        block = Block("src/jsc/bindings/highway_zstd_stages.cpp", self.function.name)
        return {"assembly": {self.function.source_name: block}}

    def pre(self, s, a):
        facts = {"count": And(ULE(a.count, END_MAX), Or(ULE(a.count, 256), ULE(a.c.end, END_MAX)))}
        return facts | {"covered": ULE(a.covered, 0xF000)} | self.spanned(s, a, a.count)

    def chosen(self, s, a, count, within, last=None):
        also = partial(self.is_chosen, SimpleNamespace(**vars(a) | {"within": within}))
        return self.matches(s, a.c, CHOSEN, count, a.covered, also, last)

    def post(self, s, a, new, result):
        return self.chosen(s, a, result, new.within)

    def cuts(self, a):
        w = self.w
        end_of = high if self.is_arm64 else lambda it: it

        def prepared(s, count):
            span = partial(w.get, s, "spans")
            is_limit = lambda at, it: Or(
                it == 0, And(ULT(low(span(at)), it), ULT(it, 1 << 16), ULE(it + 3, high(span(at))))
            )
            if self.is_arm64:
                return w.all_(s, "positions", count, lambda at, it: And(low(it) == 0, is_limit(at, high(it))))
            ends = w.all_(s, "distances", count, lambda at, it: it == high(span(at)))
            return w.all_(s, "positions", count, is_limit) | ends

        def counted(to, covered, within):
            near = a.c.end + 72
            passed = sum(one_if(And(UGE(covered, it), UGT(it, near))) for it in (a.far, a.farther))
            is_bounded = And(ULE(4 * to, least(covered, near) + 4 * passed), ULE(a.covered + 4 * to, covered))
            return And(ULT(covered, 1 << 16), is_bounded, ULE(within, to), Or(within == to, UGE(covered, a.c.end)))

        def choosing(s):
            (at, is_at), (to, is_to), covered = w.entry(s, "at", step=8), w.entry(s, "to"), end_of(s["covered"])
            return (
                {
                    "at": And(is_at, ULT(at, a.count + 8), is_to, ULE(to, at)),
                    "covered": covered == If(to == 0, a.covered, high(w.get(s, "chosen", to - 1))),
                    "counted": counted(to, covered, s["within"]),
                }
                | prepared(s, at + 8)
                | self.chosen(s, a, to, s["within"], covered)
            )

        def turns(s):
            """Whether it is taken, the span, and before that how many were taken and what they cover."""
            covered, count, within, at = s["earlier"], BitVecVal(0, 32), s["within"], w.entry(s, "at")[0]
            for it in range(9):
                is_taken, span = s["taken"] >> it & 1 == 1, w.get(s, "spans", at + it)
                yield is_taken, span, count, covered, within
                covered, count = If(is_taken, high(span), covered), count + one_if(is_taken)
                within += one_if(And(is_taken, ULT(high(span), a.c.end)))

        def taken(s):
            *all_, last = turns(s)
            is_long = [Implies(is_taken, UGE(high(it), most(low(it), b) + 4)) for is_taken, it, _, b, _ in all_]
            return {"taken": And(ULT(s["taken"], 256), end_of(s["covered"]) == last[3], *is_long)}

        def progress(s):
            all_, to = list(turns(s)), w.entry(s, "to")[0]
            ahead = [ULE(covered + 4 * (all_[8][2] - count), all_[8][3]) for _, _, count, covered, _ in all_[::-1]]
            return dict(enumerate([counted(to + count, *rest) for _, _, count, *rest in all_] + ahead))

        def put(s):
            *all_, last = turns(s)
            (at, _), (to, _) = w.entry(s, "at"), w.entry(s, "to")
            is_from = lambda it, lane: And(
                all_[it][0],
                all_[it][2] == lane,
                *(w.get(s, a, to + lane) == w.get(s, b, at + it) for a, b in zip(CHOSEN, FOUND)),
                lane == 0 or high(w.get(s, "chosen", to + lane - 1)) == all_[it][3],
            )
            return {it: Or(ULE(last[2], it), *(is_from(a, it) for a in range(it, 8))) for it in range(8)}

        return [
            Note("prepare(to);", note=lambda s: {"within": BitVecVal(0, 32)}),
            Loop("at < end; at = Opaque(at + 8))", choosing, self.onward, defined=["covered"]),
            Cut(
                "size_t taken = 0;",
                lambda s: prepared(s, w.entry(s, "at")[0] + 16),
                note=lambda s: {"earlier": end_of(s["covered"])},
            ),
            Cut(
                "const Kept kept(taken);",
                taken,
                forget={"taken": 8, "covered": 4},
                defined=["covered"],
                lemmas=progress,
            ),
            Note("to += CountBits(taken);", lemmas=put, note=lambda s: {"within": list(turns(s))[8][4]}),
        ]


class StartSooner(Step):
    def __init__(self, world, function):
        super().__init__(world, function)
        self.changes = {"chosen": lambda a: [world.place("chosen", BitVecVal(0, 32), 1)]}

    def arguments(self, s, *rest):
        a = super().arguments(s, *rest)
        a.span, a.offset = (self.w.get(s, it, BitVecVal(0, 32)) for it in CHOSEN)
        return a

    def pre(self, s, a):
        is_match = And(ULE(low(a.span), a.c.limit), ULE(a.offset, a.c.base + low(a.span)))
        is_defined = And([self.w.has(s, it, BitVecVal(0, 32)) for it in CHOSEN])
        return {"match": And(is_defined, is_match), "lowest": ULE(a.lowest, self.w.len)}

    def post(self, s, a, new, result):
        span = And(high(new.span) == high(a.span), ULE(low(new.span), low(a.span)))
        return {"span": span, "sooner": ULE(result, less(a.c.base, a.lowest))} | self.pre(s, new)

    def cuts(self, a):
        at = lambda s: s.offset("at", self.w.parts["input"]) + wide(a.c.base)
        start = lambda: wide(a.c.base + low(a.span))
        is_in = lambda s: {
            "at": And(ULE(at(s), start()), Or(at(s) == start(), UGE(at(s), wide(most(a.lowest, a.offset)))))
        }
        return [Loop("while (at - first >= 32 &&", is_in, at), Loop("while (at > first &&", is_in, at)]


class OpenLen(Step):
    def __init__(self, world, function):
        super().__init__(world, function)
        self.changes = {"chosen": lambda a: [world.place("chosen", BEFORE, 1), world.place("chosen", a.count, 9)]}

    def pre(self, s, a):
        return {"few": ULE(a.count, MATCHES_MAX)} | self.w.all_(s, "chosen", a.count)

    def cuts(self, a):
        is_in = lambda s: {"i": ULE(s["i"], wide(a.count + 8))}
        return [Loop("i <= count; i += 8)", is_in, up("i"), defined=["sums"])]


class ListOpen(Step):
    # The ghost tells whether the position is behind the start of an open stretch, and not behind its end.
    view = {"spans": (ROOM, 1), "inside": lambda: Cells(0, 4 * ROOM, 1)}
    notes, sets = ("inside",), ("listed",)

    def __init__(self, world, function):
        super().__init__(world, function)
        self.changes = dict.fromkeys(["positions", "offsets", "spans", "symbols", "masks"])
        self.changes["chosen"] = lambda a: [world.place("chosen", it, 1) for it in (BEFORE, a.count)]

    def pre(self, s, a):
        c, from_ = a.c, vars(a)["from"]

        def is_match(number, span):
            before = If(number == 0, margin(c, 8), high(self.w.get(s, "chosen", number - 1)))
            return And(UGE(high(span), most(low(span), before) + 4), Or(number + 1 == a.count, ULT(high(span), c.end)))

        facts = {"len": ULE(c.end, END_MAX), "from": And(UGE(from_, margin(c, 8)), ULT(from_, c.end))}
        facts["few"] = ULE(a.count, MATCHES_MAX)
        return facts | self.w.all_(s, "chosen", a.count, is_match) | self.w.all_(s, "ranks", c.end + 71)

    def given(self, s, a):
        return self.w.all_(s, "inside", 1 << 16, lambda _, it: it == 0)

    def noted(self, s, a):
        w, end = self.w, a.c.end
        return (
            w.all_(s, "symbols", a.count, lambda _, it: ULT(it, end))
            | w.all_(s, "offsets", LShR(end, 5) + 1, lambda number, it: ULE(it, 32 * number))
            | w.all_(s, "masks", LShR(end, 3) + 4)
        )

    def post(self, s, a, new, result):
        return {"listed": new.listed == result} | self.picked(s, a.c, result, 8) | self.noted(s, a)

    def cuts(self, a):
        w, stop_mark = self.w, 8 if self.is_arm64 else 64

        def stretches(s):
            count, end = a.count, a.c.end
            done, start = least(resized(s["i"]), count + 1), lambda it: least(high(w.get(s, "chosen", it - 1)), end)

            def is_stop(number, stop):
                gap = one_if(number + 1 != count)
                return And(
                    ULE(start(number), stop), ULE(stop, end), Or(number == count, ULT(stop + gap, start(number + 1)))
                )

            facts = {"i": And(s["i"] & 7 == 0, ULE(s["i"], wide(count + 8)))}
            return facts | w.all_(s, "offsets", done, lambda a, b: b == start(a)) | w.all_(s, "symbols", done, is_stop)

        def marks(s, next_start, is_last):
            def holds(at, mark):
                inside, stops = lambda at: w.get(s, "inside", at) != 0, w.get(s, "spans", at + 1) & stop_mark != 0
                return And(
                    mark & ~(128 | stop_mark) == 0,
                    Implies(Or(stops, inside(at + 1)), And(Or(inside(at), mark & 128 != 0), stops != inside(at + 1))),
                    Implies(inside(at), And(mark & 128 == 0, ULT(at, next_start))),
                    Implies(Or(inside(at), mark & 128 != 0), And(ULE(at, a.c.end), Or(stops, inside(at + 1)))),
                    Implies(UGE(at, next_start), Or(mark == 0, And(mark == stop_mark, is_last, at == next_start))),
                    Implies(ULT(at, margin(a.c, 8)), And(mark == 0, Not(stops))),
                )

            return w.all_(s, "spans", a.c.end + 70, holds) | w.all_(s, "inside", 1, lambda _, it: it == 0)

        def marking(s):
            start = w.get(s, "offsets", resized(s["i"]))
            facts = {"i": And(ULE(s["i"], wide(a.count)), UGE(start, margin(a.c, 8)))}
            return facts | marks(s, start, resized(s["i"]) == a.count)

        def mark(s, number):
            start, stop = (wide(w.get(s, it, number)) for it in ("offsets", "symbols"))
            w.parts["inside"].fill_with(s, start + 1 + FRONT, stop - start, Value.of(BitVecVal(1, 8)))
            return {"last_stop": resized(stop)}

        def marked(s):
            last = {"last": And(ULE(s["last_stop"], a.c.end), w.get(s, "spans", s["last_stop"] + 1) == stop_mark)}
            return last | marks(s, a.c.end + 1, True)

        def masks(s, count):
            def holds(number, it):
                is_in = If(ULE(8 * number, a.c.end), LShR(it, a.c.end + 1 - 8 * number), it) == 0
                return And(
                    Or(number != LShR(s["last_stop"], 3), it != 0), is_in, Or(UGE(number, margin(a.c, 1)), it == 0)
                )

            return w.all_(s, "masks", count, holds)

        def subtracting(s):
            (at, is_entry), borrow = w.entry(s, "at", "spans", 32), s["borrow"]
            return (
                {
                    "words": s.offset("words", w.parts["masks"]) == w.parts["masks"].start + FRONT + wide(LShR(at, 3)),
                    "at": And(is_entry, ULE(at, a.c.end + 32)),
                    "before": ULE(s["before"], at),
                    "borrow": Or(borrow == 0, And(borrow == -1, at != 0, w.get(s, "inside", at) != 0)),
                }
                | masks(s, LShR(at, 3))
                | w.all_(s, "offsets", LShR(at, 5), lambda number, it: ULE(it, 32 * number))
            )

        def subtracting_more(s):
            (at, is_entry), (ranks, is_rank) = w.entry(s, "at", "spans"), w.entry(s, "ranks", "ranks")
            at -= 1
            return {
                "words": s.offset("words", w.parts["masks"]) == w.parts["masks"].start + FRONT + wide(LShR(at, 3)),
                "at": And(is_entry, at & 63 == 0, ULE(at, a.c.end + 64), is_rank, ranks == at),
                "early": (s["early"] < 0) == (w.get(s, "spans", at) & 128 != 0),
                "open": And((s["open"] < 0) == (w.get(s, "inside", at) != 0), Or(at != 0, s["open"] == 0)),
            } | masks(s, LShR(at, 3))

        def adding(s):
            at, is_entry = w.entry(s, "at", step=4)
            facts = {"at": And(is_entry, ULE(at, 136)), "before": And([ULE(it, 32 * at) for it in s.lanes("before", 4)])}
            return facts | w.all_(s, "offsets", at, lambda number, it: ULE(it, 32 * number))

        def listing(s, next_, is_due):
            """From the byte `next_` of the masks on."""
            c, (listed, is_entry) = a.c, w.entry(s, "ListOpen.listed", "positions")
            listed = wide(listed)
            is_last = lambda number: And(wide(number) + 1 == listed, UGT(8 * next_, wide(c.end)))
            is_in = lambda at, it: And(UGE(it - c.index, margin(c, 8)), Or(ULT(it - c.index, c.end), is_last(at)))
            return {
                "listed": And(is_entry, ULE(listed, 8 * next_), ULE(listed, wide(c.end + 1))),
                "the last is listed": Or(listed != 0, is_due(wide(LShR(s["last_stop"], 3)))),
            } | w.all_(s, "positions", resized(listed), is_in)

        def in_blocks(s):
            first = s["first"]
            return {"first": And(first & 63 == 0, ULE(first, 576))} | listing(s, first, lambda it: UGE(it, first))

        def densely(s):
            at = s["at"]
            lanes = And([it == s["index"] + 8 * resized(at) for it in s.lanes("positions", 4)])
            return {"lanes": lanes, "at": ULE(at - s["first"], 64)} | listing(s, at, lambda it: UGE(it, at))

        def sparsely(s):
            first, used = s["first"], s["used"]
            is_due = lambda it: And(UGE(it, first), Or(UGE(it, first + 64), LShR(used, it - first) & 1 == 1))
            return listing(s, first + zeros_in_front(bits_of(used)), is_due)

        words = [Loop("at <= end; at = Opaque(at + 32))", subtracting, self.onward)]
        if self.is_arm64:
            read = lambda s: {"mark": w.has(s, "spans", w.entry(s, "at", "spans")[0] - 1)}
            words = [
                Loop("at <= end; at += 64,", subtracting_more, self.onward, lemmas=read, defined=["last_ranks", "early", "open"]),
                Cut("Lanes<uint32_t, 4> before = 0;", lambda s: masks(s, (LShR(a.c.end, 3) | 7) + 65)),
                Loop("at + kMasks < words; at += 4)", adding, self.onward, defined=["before"]),
            ]
        return [
            Loop("i <= count; i += 8)", stretches, up("i")),
            Loop("for (size_t i = 0; i < count; i++)", marking, up("i")),
            Note("borders[starts[i]] = 128,", note=lambda s: mark(s, resized(s["i"]))),
            Note("borders[starts[count]] |= 128,", note=lambda s: mark(s, a.count)),
            Cut("uint32_t* words = c.scratch + kMasks;", marked),
            *words,
            Cut("const uint8_t* masks =", lambda s: masks(s, (LShR(a.c.end, 3) | 63) + 5)),
            Loop("first <= c.end / 8; first += 64)", in_blocks, up("first")),
            Loop("at < first + 64; at++", densely, up("at")),
            Loop("for (; used; used &= used - 1)", sparsely, lambda s: s["used"]),
            Note("return listed -", note=lambda s: {"listed": w.entry(s, "ListOpen.listed", "positions")[0] - 1}),
        ]


class Rejoin(Step):
    changes = dict.fromkeys(["positions", "distances"])

    def pre(self, s, a):
        w, facts = self.w, {"len": ULE(a.c.end, END_MAX), "few": ULE(a.count, MATCHES_MAX)}
        matches = w.all_(s, "chosen", a.count, lambda _, it: self.is_entry(a, 8, it)) | w.all_(s, CHOSEN[1], a.count)
        return facts | matches | ListOpen.noted(self, s, a) | self.post(s, a, a, None)

    def post(self, s, a, new, result):
        is_entry = lambda _, it: self.is_entry(a, 8, it - a.c.index)
        return self.w.all_(s, "positions", a.listed, is_entry) | self.w.all_(s, "distances", a.listed)

    def cuts(self, a):
        def rejoining(s):
            at, is_entry = self.w.entry(s, "at")
            return {"at": And(is_entry, ULE(at, a.count))} | self.post(s, a, a, None)

        return [Loop("at != end; at = Opaque(at + 1))", rejoining, self.onward)]


class FindPeriod(Step):
    def post(self, s, a, new, result):
        return {"period": ULT(result, 16)}


class Walk(Step):
    changes = dict.fromkeys([*FOUND, "table0", "table1"])
    sets = ("c.end",)

    def pre(self, s, a):
        is_near = And(ULE(a.sink.anchor, self.w.len), ULE(a.sink.anchor, a.c.base + 96))
        return {
            "len": And(ULT(a.c.start, a.c.end), ULE(a.c.end, END_MAX)),
            "anchor": is_near,
            "short": ULT(a.short_len - 4, 5),
        }

    def post(self, s, a, new, result):
        facts = {"end": And(ULT(a.c.start, new.c.end), ULE(new.c.end, a.c.end))}
        return facts | self.matches(s, a.c, FOUND, result, less(a.sink.anchor, a.c.base))

    def walking(self, a, s):
        (to, is_entry), covered, anchor = self.w.entry(s, "to"), less(a.sink.anchor, a.c.base), resized(s["anchor"])
        end = resized(s.words("c", 5)[4] >> 32)
        return {
            "end": And(ULT(a.c.start, end), ULE(end, a.c.end)),
            "at": And(ULE(s["anchor"], s["at"]), ULE(wide(a.c.start), s["at"]), ULE(s["at"], wide(limit_of(a.c)))),
            "to": And(is_entry, ULE(4 * to, a.c.end + 4), ULE(4 * to + covered, anchor)),
            "anchor": anchor == If(to == 0, covered, high(self.w.get(s, "spans", to - 1))),
        } | self.matches(s, a.c, FOUND, to, covered, last=anchor)

    def cuts(self, a):
        def best(s):
            start, end, offset, at = (s[f"Walk.{it}"] for it in ("start", "end", "offset", "at"))
            is_match = And(
                ULE(start, at + 1), ULT(wide(offset - 1), wide(a.c.base) + start), UGE(end, most(start, at) + 4)
            )
            return {
                "best": And(
                    s["Walk.best"] >= s["least"], Or(s["Walk.best"] == 0, And(is_match, ULE(end, wide(limit_of(a.c)))))
                ),
            }

        found, left = dict(start=8, end=8, offset=4, best=4), lambda s: s["__end0"] - s["__begin0"]
        to_offer = lambda s: {"left": And(left(s) & 3 == 0, ULE(left(s), 4 * self.numbers[0]))}
        return [
            Loop("at + 1 < c.end;)", partial(self.walking, a), up("at")),
            Note("int32_t best = 0;", note=lambda s: {"least": BitVecVal(0, 32)}),
            Note("offer_all(at + 1,", note=lambda s: {"least": BitVecVal(1, 32)}),
            Return("const auto offer = ", best, forget={f"Walk.{a}": b for a, b in found.items()}),
            Loop("for (const uint32_t candidate : candidates)", lambda s: best(s) | to_offer(s), left),
            Loop("while (start > anchor &&", lambda s: best(s) | {"found": s["best"] > 0}, lambda s: s["start"]),
        ]


class Hurry(Walk):
    changes = dict.fromkeys([*FOUND, "table1"])

    def cuts(self, a):
        reaches = lambda s, offset, at: ULT(wide(s[offset] - 1), wide(a.c.base) + s[at])
        repeats = lambda s: {"repeats": And(reaches(s, "recent", "at"), reaches(s, "second", "at"))}
        stays = lambda s: resized(s.words("c", 5)[4] >> 32) == a.c.end
        on = lambda s: And(stays(s), ULE(s["began"], s["at"]), ULT(s["at"], wide(a.c.end - 2)))
        looking = lambda s: {"found": s["found"] == s["at"], "at": And(on(s), ULT(s["at"], s["last"]))}
        found = lambda s: {"found": And(on(s), ULE(s["found"] - s["at"], 2), reaches(s, "offset", "at"))}
        sooner = lambda s: {"found": And(ULE(s["found"], s["end"] - 4), reaches(s, "offset", "found"))}
        return [
            Loop(
                "while (at + 2 < c.end)",
                lambda s: self.walking(a, s) | repeats(s) | {"end": stays(s)},
                up("at"),
                note=lambda s: {"began": s["at"]},
            ),
            Loop("if (is_same(at + 2, recent))", looking, up("at")),
            Cut("const size_t end = Extend(c, found", found, forget={"found": 8, "offset": 4, "at": 8}),
            Loop("while (found > anchor &&", sooner, lambda s: s["found"]),
        ]


class Number(Step):
    sets = ("repeats.recent", "repeats.second", "repeats.third")

    def __init__(self, world, function):
        super().__init__(world, function)
        self.lists = spans, offsets = CHOSEN if 4 * self.numbers[0] > world.parts["chosen"].start else FOUND
        self.changes = dict.fromkeys(["positions", "distances", *CHOSEN * (self.lists == FOUND)]) | {
            spans: lambda a: [world.place(spans, BEFORE, 1), world.place(spans, a.count, 8)],
            offsets: lambda a: [world.place(offsets, BEFORE - 2, 3), world.place(offsets, a.count, 8)],
        }

    def pre(self, s, a):
        return {"some": a.count != 0} | self.matches(s, a.c, self.lists, a.count, less(a.anchor, a.c.base))

    def lens(self, s, spans, done, count):
        w, last = self.w, high(self.w.get(s, spans, count - 1))

        def holds(number, it):
            before, end = (high(w.get(s, spans, number - back)) for back in (1, 0))
            is_sequence = And(UGE(high(it), 4), ULE(end + 4 * (count - 1 - number), last))
            return And(
                w.has(s, spans, number - 1),
                ULE(before + low(it), end),
                ULE(end, last),
                If(ULT(number, count), is_sequence, And(it == 0, end == last)),
            )

        return w.all_(s, "positions", done, holds)

    def values(self, s, count, final):
        """The others are 1 to 3."""
        holds = lambda number, it: ULT(it - 1, If(ULT(number, final), BitVecVal(1 << 25, 32), 3))
        return self.w.all_(s, "distances", count, holds)

    def numbered(self, s, c, spans, count, anchor, recent):
        w, whole, covered = self.w, count + 7 & -8, less(anchor, c.base)
        is_last = lambda it: And(ULE(covered + 4 * count, it), ULE(it, limit_of(c)), ULE(recent, c.base + it))
        facts = {"count": ULT(count - 1, MATCHES_MAX), "before": high(w.get(s, spans, BEFORE)) == covered}
        facts["last"] = w.has(s, spans, count - 1, lambda it: is_last(high(it)))
        return facts | self.lens(s, spans, whole, count) | self.values(s, whole, whole)

    def post(self, s, a, new, result):
        return self.numbered(s, a.c, self.lists[0], a.count, a.anchor, new.repeats.recent)

    def cuts(self, a):
        w, is_chosen = self.w, self.lists == CHOSEN

        def up_to(step, facts):
            def invariant(s):
                at, is_entry = w.entry(s, "at", step=step)
                return {"at": And(is_entry, ULT(at, a.count + step))} | facts(s, at)

            return invariant

        first = lambda s, at: self.lens(s, self.lists[0], at, a.count) | self.values(s, at, at * is_chosen)
        older = lambda s, at: w.all_(s, "chosen", at) | w.all_(s, "chosen_offsets", at)
        final = lambda s, at: self.values(s, a.count + 7 & -8, at)
        cuts = [Loop("at = Opaque(at + 8), earlier = 0)", up_to(8, first), self.onward, defined=["repeating"])]
        if is_chosen:
            return cuts + [
                Loop("in_a_row < 3;)", up_to(1, lambda *_: {}), lambda s: ~self.onward(s)),
                Loop("for (; at != end; at++)", up_to(1, lambda *_: {}), self.onward),
            ]
        return cuts + [
            Loop("at != end; at = Opaque(at + 1))", up_to(1, older), self.onward),
            Loop("at < end; at = Opaque(at + 8))", up_to(8, final), self.onward, defined=["repeating"]),
        ]


earlier = lambda: wide(less(given("c.base"), given("sink.anchor"))) - wide(given("sooner"))
behind = lambda name, size: Partial(-size, BitVec(f"{name}.room", 64), -size)


class Emit(Number):
    changes = dict.fromkeys(["symbols", "literals", "sequences"])
    sets = ("sink.anchor", "sink.literals", "sink.sequence_count")
    cases = [{"spans": 16 + it * ROOM} for it in (3, 4)]
    __init__ = Step.__init__
    # Any of the literals.
    byte = BitVec("byte", 64)
    # Offsets count from where those behind the origin go.
    view = {
        "literals": lambda: behind("literals", wide(given("sink.literals")) + earlier()),
        "sequences": lambda: behind("sequences", 12 * wide(given("sink.sequence_count"))),
    }

    @property
    def options(self):
        groups = lambda: [Pointers(8, self.w.parts["literals"])]
        return {"variables": {"groups": groups, "tail": lambda: [Partial(0, 64, 0)]}}

    def list_of(self, a):
        return "chosen" if simplify(a.spans).as_long() == 16 + 4 * ROOM else "spans"

    def pre(self, s, a):
        numbered = self.numbered(s, a.c, self.list_of(a), a.count, a.sink.anchor, a.sink.recent)
        before, room = less(a.c.base, a.sink.anchor), self.w.room
        fits = [
            wide(a.sink.literals) + wide(before) <= room("literals"),
            12 * wide(a.sink.sequence_count) <= room("sequences"),
        ]
        return {"sooner": ULE(a.sooner, before), "view": And(fits)} | numbered | self.is_sink(s, a.sink)

    def post(self, s, a, new, result):
        return self.symbols(s, a.count) | self.is_sink(s, new.sink)

    def proved(self, s, a, new, result):
        return self.post(s, a, new, result) | self.copied(
            self.byte < self.w.parts["literals"].start + wide(new.sink.literals)
        )

    def copied(self, holds):
        return {"literals": ForAll(self.w.parts["literals"], lambda at: And(at == self.byte, holds))}

    def cuts(self, a):
        w, byte = self.w, self.byte
        literals = lambda s, name="literals": s.offset(name, w.parts["literals"])
        # Whether there can be so many literals in front of an entry.
        end_of = lambda s, number: wide(high(w.get(s, self.list_of(a), number)))
        precedes = lambda s, it, number: And(ULT(it, 1 << 16), ULE(it + end_of(s, BEFORE), end_of(s, number - 1)))
        len_ = lambda s, number: low(w.get(s, "positions", number))
        symbols = lambda s, more=0: self.symbols(s, least(w.entry(s, "at")[0] + more, a.count))
        group = lambda s, number: s.part("groups").read(s, resized(8 * number, 6))

        def start(s, slot, block, lane):
            """Of the literals of an entry."""
            return group(s, slot).term + wide(sum(If(UGT(lane, it), len_(s, block + it), 0) for it in range(8)))

        def written(s, also=False):
            end = s.offset("to", w.parts["sequences"])
            sequences = {"sequences": ForAll(w.parts["sequences"], lambda at: at < end)}
            return sequences | self.copied(Or(And(byte < literals(s), s["is_due"] == 0), also))

        def emitting(s):
            (at, is_entry), spans = w.entry(s, "at", step=8), w.parts[self.list_of(a)]
            return (
                {
                    "ends": s.offset("ends", spans) == s.offset("at", spans) + (spans.start + FRONT - 4),
                    "to": s.offset("to", w.parts["sequences"]) == 12 * wide(at),
                    "at": And(is_entry, ULT(at, a.count + 8)),
                    "room": And(precedes(s, literals(s), at), precedes(s, literals(s), a.count)),
                }
                | symbols(s)
                | written(s)
            )

        def due(s, groups):
            slot, block, lane = s["slot"], s["block"], s["lane"]
            behind = byte - start(s, slot, block, lane)
            is_entry = And(ULT(slot, groups), ULT(lane, 8), block == w.entry(s, "first")[0] + 8 * slot)
            is_in = And(UGE(behind, 32), ULT(behind, wide(len_(s, block + lane))))
            is_noted = LShR(s["redone"], wide(8 * slot + lane)) & 1 == 1
            return {"due": And([Or(s["is_due"] == 0, it) for it in (is_entry, is_in, is_noted)])}

        def redone(s, at_least):
            (at, _), (first, _) = w.entry(s, "at"), w.entry(s, "first")
            return {"redone": LShR(s["redone"], wide(most(least(at, a.count) - first, at_least))) == 0}

        def in_groups(s):
            (at, _), (first, _), count = w.entry(s, "at"), w.entry(s, "first"), resized(s["group"])

            def is_group(index):
                number = resized(LShR(index, 3))
                fits = And(
                    Not(formula(group(s, number).poison)), precedes(s, group(s, number).term, first + 8 * number)
                )
                return Implies(ULT(number, count), fits)

            facts = {
                "group": And(ULE(s["group"], 8), at == first + 8 * count),
                "groups": ForAll(s.part("groups"), is_group),
            }
            return emitting(s) | facts | redone(s, 1) | due(s, count)

        def stored(s):
            end = s.offset("to", w.parts["sequences"]) + 96
            return symbols(s, 8) | {"to": ForAll(w.parts["sequences"], lambda at: at < end)}

        def in_group(s, lane=lambda s: s["i"]):
            at, slot, lane = w.entry(s, "at")[0], resized(s["group"]), resized(lane(s))
            facts = {"start": start(s, slot, at, lane) == literals(s), "i": ULE(s["i"], 8)}
            facts["room"] = And(precedes(s, literals(s), at + lane), precedes(s, literals(s), a.count))
            return facts | due(s, slot + 1) | self.copied(And(byte < literals(s), s["is_due"] == 0))

        def is_left(s, lane):
            behind = byte - literals(s)
            return And(UGE(behind, 32), ULT(behind, wide(len_(s, w.entry(s, "at")[0] + resized(lane(s))))))

        def next_(s, lane=lambda s: s["i"]):
            at, slot, lane = w.entry(s, "at")[0], resized(s["group"]), resized(lane(s))
            end = literals(s) + wide(len_(s, at + lane))
            is_lane = [Implies(lane == it, len_(s, at + lane) == len_(s, at + it)) for it in range(8)]
            follows = [Implies(lane == it, start(s, slot, at, lane + 1) == end) for it in range(8)]
            fits = [precedes(s, end, at + lane + 1), precedes(s, end, a.count)]
            return dict(enumerate(is_lane + follows + [Or(lane == 8, it) for it in fits]))

        def leave(s, lane=lambda s: s["i"]):
            entry = {"slot": resized(s["group"]), "block": w.entry(s, "at")[0], "lane": resized(lane(s))}
            return entry | {"is_due": BitVecVal(1, 32)} if s.knows(is_left(s, lane)) else {}

        def redoing(s):
            count = LShR(w.entry(s, "at")[0] - w.entry(s, "first")[0], 3)
            return redone(s, 0) | due(s, count) | symbols(s) | written(s)

        def copying(s):
            behind = byte - literals(s, "copy")
            facts = {"done": And(UGE(s["done"], 32), ULT(s["done"], s["len"]))}
            return facts | {"literals": written(s, And(UGE(behind, 32), ULT(behind, s["done"])))["literals"]}

        def adds_up(s):
            slot = resized(LShR(s["i"], 3))
            block, lanes = w.entry(s, "first")[0] + 8 * slot, range(simplify(s["i"] & 7).as_long() + 1)
            starts = [start(s, slot, block, BitVecVal(it, 32)) for it in lanes]
            return {at: precedes(s, it, block + at) for at, it in enumerate(starts)} | {
                8: precedes(s, starts[-1], a.count)
            }

        def fits(s):
            is_it = And(s["is_due"] != 0, s["i"] == wide(8 * s["slot"] + s["lane"]))
            return {
                "i": s["i"] == lowest(s),
                "copy": precedes(s, literals(s, "copy"), w.entry(s, "entry")[0]),
                "end": precedes(s, literals(s, "copy") + s["len"], a.count),
                "start": Implies(is_it, literals(s, "copy") == start(s, s["slot"], s["block"], s["lane"])),
            }

        lowest = lambda s: zeros_in_front(bits_of(s["redone"]))
        split = lambda s: {"i": And(s["i"] == Concat(resized(s["i/8"], 61), resized(s["i%8"], 3)), lowest(s) == s["i"])}
        ways = lambda s, lane=lambda s: s["i"]: [is_left(s, lane), Not(is_left(s, lane))]
        settle = lambda s: {"is_due": If(s["i"] == wide(8 * s["slot"] + s["lane"]), 0, s["is_due"])}

        def count(s):
            all_ = a.sink.sequence_count + a.count
            return {
                "count": ULE(4 * all_, a.c.base - w.first + resized(s["last_end"])),
                "sequences": And(ULT(all_, 1 << 16), 12 * wide(a.count + 8) <= w.parts["sequences"].stop),
                "literals": And(literals(s) == 0, s["last_end"] - end_of(s, BEFORE) + 32 <= w.parts["literals"].stop),
            }

        def is_real(s):
            number = w.entry(s, "entry")[0]
            to = s.offset("first_to", w.parts["sequences"]) + 12 * s["i"]
            return {"entry": And(ULT(number, a.count), to == 12 * wide(number))}

        copies = [
            Loop("i < 8; i++)", in_group, up("i"), ways, lemmas=next_, within="Emit"),
            Note("Store(literals, Load<U8x32>(bytes + HighHalf(", note=leave),
        ]
        if self.is_arm64:
            of_pair = partial(partial, lane=lambda s: s["i"] + s["next"])
            in_pair = lambda s: {"next": ULE(s["next"], 2)} | of_pair(in_group)(s)
            copies = [
                Loop("i < 8; i += 2)", lambda s: {"even": s["i"] & 1 == 0} | in_group(s), up("i")),
                Loop("next < 2; literals =", in_pair, up("next"), of_pair(ways), lemmas=of_pair(next_)),
                Note("Store(literals, Load<U8x32>(bytes + (spans[next]", note=of_pair(leave)),
            ]
        nothing_due = lambda s: dict.fromkeys(["is_due", "slot", "block", "lane"], BitVecVal(0, 32))
        return [
            Note("uint64_t redone = before != 0;", lemmas=count, note=nothing_due),
            Loop(
                "at < end;)",
                lambda s: {"redone": And(s["is_due"] == 0, ULE(s["redone"], 1))} | emitting(s),
                self.onward,
            ),
            Loop("group < 8 && at < end;", in_groups, up("group")),
            Cut("groups[group] = literals;", stored),
            Loop("i < 8; literals += LowHalf(", in_group, up("i"), ways, lemmas=next_),
            Note("Store(literals, Load<U8x32>(from > tail_start", note=leave),
            *copies,
            Loop("for (; redone; redone &= redone - 1)", redoing, lambda s: s["redone"]),
            Note("const size_t len = LowHalf(entry + kLens);", lemmas=is_real),
            Note("if (len > kCopied) {", note=lambda s: {"i/8": LShR(s["i"], 3), "i%8": s["i"] & 7}),
            Cut(
                "uint8_t* copy = groups[i / 8] +",
                split,
                cases=lambda s: [s["i%8"] == it for it in range(8)],
                forget=dict.fromkeys(["i", "i/8", "i%8"], 8),
                lemmas=adds_up,
            ),
            Cut("const uint8_t* from = bytes + HighHalf(entry", fits, defined=["copy"]),
            Loop("done + kCopied < len; done += kCopied)", copying, up("done")),
            Note("const uint32_t literal_len =", note=settle),
        ]


class PreferRepeats(Step):
    # The ghost has where the lane was before the step.
    view = {"positions": (2 * ROOM, 4), "distances": (0, 4), "earlier": lambda: Cells(0, 8 * ROOM, 4)}
    notes, STEPS_MAX = ("earlier",), 2 * ROOM // 24 - 1

    def __init__(self, world, function):
        super().__init__(world, function)
        self.changes = dict.fromkeys(["positions", "distances", "symbols", *FOUND]) | {
            name: lambda a, name=name, it=it: [world.place(name, BEFORE - it, 1 + it), world.place(name, a.count, 1)]
            for it, name in enumerate(CHOSEN)
        }

    def pre(self, s, a):
        facts = {"some": a.count != 0, "len": ULE(a.c.end, END_MAX), "period": ULT(a.period, 16)}
        is_near = lambda _, it: self.is_near(a, high(it))
        return facts | self.matches(s, a.c, CHOSEN, a.count, less(a.sink.anchor, a.c.base), is_near)

    def post(self, s, a, new, result):
        return self.matches(s, a.c, FOUND, result, less(a.sink.anchor, a.c.base))

    def cuts(self, a):
        w = self.w
        lane_of = lambda s, name, lane: select(lane & 7, s.lanes(name, 4))
        # Of a step of a lane.
        is_first = lambda number: ULT(URem(resized(number, 14), 24), 8)

        def stepping(s):
            (step, is_entry), c = w.entry(s, "step", "positions"), a.c

            def is_step(number, span):
                before, is_taken = w.get(s, "earlier", number), w.get(s, "positions", number + 16) == 1
                after = If(ULT(number + 24, step), w.get(s, "earlier", number + 24), lane_of(s, "at", number))
                is_match = And(UGE(high(span), most(low(span), before) + 4), before < s.lanes("last", 4)[0])
                return Implies(
                    is_first(number),
                    And(
                        high(span) == after,
                        ULE(high(span), lane_of(s, "at", number)),
                        ULT(before, 1 << 16),
                        ULE(w.get(s, "positions", number + 16), 1),
                        If(is_taken, is_match, high(span) == before),
                        Implies(is_taken, ULT(w.get(s, "positions", number + 8) - 1, c.base + low(span))),
                    ),
                )

            lanes = zip(*(s.lanes(it, 4) for it in ("at", "recent", "second", "next", "stop")))
            is_lane = lambda at, a, b, *rest: And(
                ULE(at, limit_of(c)), ULT(a - 1, c.base + at), ULT(b - 1, c.base + at), ULE(*rest)
            )
            return (
                {
                    "step": And(is_entry, ULE(step, 24 * self.STEPS_MAX), URem(resized(step, 14), 24) == 0),
                    "lanes": And([is_lane(*it) for it in lanes]),
                    "is_useful": And([Or(it == 0, it == -1) for it in s.lanes("is_useful", 4)]),
                }
                | w.all_(s, "positions", step, is_step)
                | w.all_(s, "earlier", 0)
            )

        def older(s):
            return {at: Or(ULT(it, 2), w.has(s, "chosen", it - 2)) for at, it in enumerate(s.lanes("next", 4))}

        def extending(s):
            lanes = zip(*(s.lanes(it, 4) for it in ("is_early", "start", "end")))
            is_long = [Or(a_ == 0, And(UGE(c, b + 4), ULE(c, limit_of(a.c)))) for a_, b, c in lanes]
            goes_on = [Or(s["go_on"] >> at & 1 == 0, it != 0) for at, it in enumerate(s.lanes("is_early", 4))]
            is_small = [ULT(it, 1 << 17) for it in s.lanes("end", 4)]
            return {"end": And(*is_long, *is_small), "go_on": And(ULT(s["go_on"], 256), *goes_on)}

        def runs(s):
            lanes = zip(*(s.lanes(it, 4) for it in ("at", "start", "end", "repeated")))
            is_run = lambda at, start, end, it: And(
                ULT(start - at, 30),
                ULE(end - at, 30),
                Or(start - at == 29, UGE(end, start + 4)),
                ULT(it - 1, a.c.base + at),
            )
            return {"runs": And([is_run(*it) for it in lanes])}

        def remember(s):
            offset = s.offset("step", w.parts["positions"]) - w.parts["positions"].start
            s.store(Value.of(w.parts["earlier"].region.anchor + offset), s.value("at"), 1)
            return {}

        def moved(s, last, lanes):
            """So many lanes have got far."""
            (to, is_entry), near, covered = w.entry(s, "to"), a.c.end + 72, less(a.sink.anchor, a.c.base)
            passed = lanes + sum(one_if(And(UGE(last, it), UGT(it, near))) for it in (a.far, a.farther))
            return {
                "to": And(is_entry, ULT(last, 1 << 16), ULE(4 * to, least(last, near) + 4 * passed)),
                "last": And(ULE(covered + 4 * to, last), Or(to == 0, ULE(high(w.get(s, "spans", to - 1)), last))),
            } | self.matches(s, a.c, FOUND, to, covered)

        def in_steps(s):
            (from_, is_entry), (step, _) = w.entry(s, "from'", "positions"), w.entry(s, "step", "positions")
            return {"from": And(is_entry, ULT(from_, step + 8), wide(URem(resized(from_, 14), 24)) == s["lane"])}

        def moving(s):
            (from_, _), (step, _), lane = (
                w.entry(s, "from'", "positions"),
                w.entry(s, "step", "positions"),
                resized(s["lane"]),
            )
            has_moved, covered = s["to"] != s["before"], s["covered"]
            at = If(ULT(from_, step), w.get(s, "earlier", from_), lane_of(s, "at", lane))
            is_ahead = Or(UGE(from_, step), UGE(high(w.get(s, "positions", from_)), covered + 4))
            is_far = one_if(And(has_moved, at >= s.lanes("last", 4)[0]))
            facts = {"ahead": And(UGE(w.entry(s, "to")[0], w.entry(s, "before")[0]), Or(has_moved, is_ahead))}
            return in_steps(s) | facts | moved(s, If(has_moved, at, covered), lane + is_far)

        def rest(s):
            from_, is_entry = w.entry(s, "from'")
            return {"from": And(is_entry, ULE(from_, a.count))} | moved(s, s["covered"], resized(s["lane"]) + 1)

        vectors = dict.fromkeys(["at", "recent", "second", "next", "is_useful"], 4)
        found = dict.fromkeys(["start", "end", "repeated", "after"], 4)
        onward = lambda name: lambda s: ~s.offset(name, w.parts["ranks"])
        stops = lambda s: {"stops": And([ULE(it, a.count) for it in s.lanes("stop", 4)])} | stepping(s)
        lanes = lambda s: {"lane": ULE(s["lane"], 8)} | moved(s, s["covered"], resized(s["lane"]))
        return [
            Note("I32x8 is_useful = 0;", lemmas=older),
            Cut("const int32_t from = period - c.base", stops, forget=vectors | {"stop": 4}, defined=vectors),
            Loop("step += 24)", stepping, onward("step"), defined=vectors, note=remember),
            Cut("const I32x8 is_early =", runs, forget=found, defined=found),
            Loop("go_on; go_on &= go_on - 1)", extending, lambda s: s["go_on"], forget={"end": 4}, defined=["end"]),
            NthLoop("for (size_t lane = 0; lane < 8; lane++) {", lanes, up("lane"), defined=["to", "covered"]),
            Loop("while (from < step &&", in_steps, onward("from'")),
            Loop("to += from[16], from += 24)", moving, onward("from'"), defined=["to"]),
            Loop("from < scratch + stop[lane]; from++)", rest, onward("from'"), defined=["to", "covered"]),
        ]


class Count(Step):
    changes = dict.fromkeys(["tally", "counts"])
    view = {"tally": lambda: Hostile(0, 928, True)}

    def pre(self, s, a):
        return {"few": ULE(a.count, MATCHES_MAX)} | self.symbols(s, a.count) | self.post(s, a, a, None)

    def post(self, s, a, new, result):
        return {"tallied": ForAll(self.w.parts["tally"], lambda at: at < 928)}

    def cuts(self, a):
        def counting(s):
            at, is_entry = self.w.entry(s, "at", "symbols")
            return {"at": And(is_entry, ULE(at, a.count))}

        loops = [Loop("at + 128 <= end; at += 128)", counting, self.onward, defined=["0"])]
        return loops + [Loop("at + 8 <= end; at += 8)", counting, self.onward)]


class Settle(Count):
    changes = {"counts": None}

    def pre(self, s, a):
        return super().post(s, a, a, None)

    def post(self, s, a, new, result):
        return {}

    def cuts(self, a):
        counts = lambda s, name: s.offset(name, self.w.parts["counts"])
        left = lambda s: s["__end2"] - s["__begin2"]
        kind = lambda s: {"kind": And(left(s) & 7 == 0, ULE(left(s), 24), counts(s, "counts") == 768 - 32 * left(s))}

        def looking(s):
            is_in = lambda it: And(it & 3 == 0, ULT(it - counts(s, "counts"), 256))
            return {it: is_in(counts(s, it)) for it in ("__first", "__result")}

        return [
            Loop("for (uint64_t seen : {", kind, left),
            Loop("for (; seen; seen &= seen - 1)", variant=lambda s: s["seen"]),
            Loop(
                "missed && taken; missed -= taken)", variant=lambda s: wide(s["missed"]) + wide(one_if(s["taken"] != 0))
            ),
            Loop("while (++__first != __last)", looking, lambda s: ~counts(s, "__first")),
        ]


class BitsPerLiteral(Step):
    view = {"sample": lambda: Hostile(0, 256)}

    def number(self, s, name, value):
        if name == "result":
            return super().number(s, name, value)
        s, at = s.copy(), s.fresh("at", 64)
        for s, term in s.either_way(value.term) or [(s, value.term)]:
            is_initialized = s.span(Value.of(term, value.poison), 256, False).initialized(s)
            s.require("the sample is initialized", Implies(ULT(at, 256), is_initialized(s.pointer(term).offset + at)))
        return None, True

    def any_value(self, s, name, *rest):
        if name == "result":
            return super().any_value(s, name, *rest)
        return Value.of(self.w.parts["sample"].region.anchor)

    def post(self, s, a, new, result):
        return {"bits": ULE(result, 109)}

    def cuts(self, a):
        at, left = lambda s: s.offset("at", self.w.parts["sample"]), lambda s: s["__end2"] - s["__begin2"]
        counts = lambda s: {"at": And(ULE(at(s), 195), *(ULE(3 * wide(it) + 3, at(s)) for it in s.lanes("same", 1)))}
        bits = lambda s: {"bits": And(ULE(left(s), 64), ULE(wide(s["bits"]), 109 * (64 - left(s))))}
        return [
            Loop("at <= sample + 3 * 64; at += 3)", counts, lambda s: ~at(s), forget={"same": 1}),
            Loop("for (const uint8_t count :", bits, left),
        ]


class Chunk(Step):
    this = "c"
    sets = [f"c.{it}" for it in "origin scratch base limit start end index".split()]

    def pre(self, s, a):
        return {"from": ULT(vars(a)["from"], self.w.len - 8), "len": ULE(a.len, 256 * 128)}

    def post(self, s, a, new, result):
        c = new.c
        return {"from": c.base + c.start == vars(a)["from"], "end": c.end == least(c.limit - 8, c.start + a.len)}


class Index(Step):
    changes = dict.fromkeys([*LISTS, "scratch", "table0"])

    def has_efforts(self, s):
        efforts = self.w.parts["efforts"]
        return {"efforts": And(has_flags(s, efforts), *(ULT(s.field(efforts, f"short_len{it}") - 4, 5) for it in "01"))}

    def pre(self, s, a):
        return self.has_efforts(s)

    def cuts(self, a):
        return [Loop("from + 8 < r->len; from += kChunk)", lambda s: {"from": ULT(s["from"], 1 << 32)}, up("from"))]


def has_flags(s, struct):
    return And([ULE(s.field(struct, it), 1) for it in struct.fields if it.startswith(("is_", "walks"))])


def is_trend(s, trend):
    return {"trend": And(has_flags(s, trend), Or(s.field(trend, "walks") == 0, ULE(s.field(trend, "idle"), 1)))}


class ChooseLen(Step):
    changes = dict.fromkeys([*LISTS, "scratch", "table1", "trend"])

    def pre(self, s, a):
        return {"at": ULE(a.at, self.w.len), "is_crowded": ULE(a.is_crowded, 1)} | self.post(s, a, a, a.len)

    def post(self, s, a, new, result):
        return {"len": ULT(result - 4, 5)} | is_trend(s, self.w.parts["trend"])

    def cuts(self, a):
        indexing = lambda s: {"from": ULT(s["from"], 1 << 32), "len": ULT(s["len"] - 4, 5)}
        return [Loop("from + 8 < at; from += kChunk)", indexing, up("from"))]


class Search(Index):
    changes = Index.changes | dict.fromkeys(["table1", "literals", "sequences", "counts", "trend", "tally"])
    sets = [*Memory.ghosts, *(f"out.{it}" for it in "sequence_count literals anchor recent second third".split())]

    @property
    def options(self):
        return {"variables": {"tally": self.w.parts["tally"].region}}

    def pre(self, s, a):
        return {"anchor": a.out.anchor == self.w.first} | self.has_efforts(s) | self.post(s, a, a, None)

    def post(self, s, a, new, result):
        return self.is_sink(s, new.out) | is_trend(s, self.w.parts["trend"])

    def cuts(self, a):
        w, small = self.w, lambda s, name, most: ULE(s[name], wide(most))
        sink = lambda s: self.struct(s, "out", s["Search.sink"])[0]
        field = lambda s, name: s.field(w.parts["trend"], name)

        def found(s):
            sink, is_fine = self.struct(s, "out", s["Search.sink"])
            facts = {"fields": is_fine} | self.is_sink(s, sink)
            return facts | is_trend(s, w.parts["trend"]) | Count.post(self, s, None, None, None)

        def searching(s):
            is_near = And(ULE(s["open_from"], s["from"]), ULE(wide(sink(s).anchor), s["from"] + 64))
            facts = {"from": And(small(s, "from", w.len), is_near), "sampled_at": UGE(s["sampled_at"], 256)}
            return found(s) | facts | hashing(s) | {"looks_random": ULE(s["looks_random"], 1)}

        def hashing(s):
            return {"short_len": And(ULT(s["Search.short_len"] - 4, 5), ULE(s["Search.later"] + 1, 3))}

        def now(s):
            c = self.struct(s, "c", s.address_of("c"))[0]
            return SimpleNamespace(c=c, covered=s["covered"], **{it: s[it] for it in w.ghosts})

        def planned(s):
            is_thin = And(UGE(field(s, "idle"), 2), Or([s["step"] == 8 << it for it in range(5)]))
            return {"is_thin": And(ULE(s["is_probe"], 1), Or(s["is_thin"] == 0, And(s["is_thin"] == 1, is_thin)))}

        def chosen(s, also):
            a, count, c = now(s), resized(s["chosen"]), now(s).c
            facts = {"small": ULT(s["chosen"], 1 << 16), "ahead": ULT(c.start, c.end)} | w.is_chunk(c)
            facts["short"] = Or(s["is_thin"] == 1, c.end - c.start == s["len"])
            return facts | self.matches(s, c, CHOSEN, count, a.covered, lambda *it: Or(s["is_thin"] == 1, also(a, *it)))

        def final(s):
            facts = {
                "small": ULT(s["chosen"], 1 << 16),
                "sooner": small(s, "sooner", less(now(s).c.base, sink(s).anchor)),
            }
            for names, case in zip((FOUND, CHOSEN), lists(s)):
                for name, it in self.matches(s, now(s).c, names, resized(s["chosen"]), s["covered"]).items():
                    is_list = isinstance(it, ForAll)
                    facts[name] = ForAll(it.part, lambda at, a=case, b=it: Implies(a, b.holds(at))) if is_list else it
            return facts

        lists = lambda s: [s["spans"] == it["spans"] for it in Emit.cases]
        is_near = lambda a, _, it: self.is_near(a, high(it))
        opened = lambda s: {"open_from": small(s, "open_from", now(s).c.base + now(s).c.end)}
        trend = lambda s: is_trend(s, w.parts["trend"])
        chosen_with_len = {f"Search.{it}": 4 for it in ("short_len", "repeats_from", "later")}
        return [
            Loop("first < 128 && !sink.anchor;", lambda s: found(s) | {"first": s["first"] & -225 == 1}, up("first")),
            Loop(
                "while (periods && !take(", lambda s: found(s) | {"none": sink(s).anchor == 0}, lambda s: s["periods"]
            ),
            Cut("if (r->len - sink.anchor >= kSampleLen) {", found),
            Loop("at + step <= r->len; at += step)", lambda s: {"at": small(s, "at", w.len)}, up("at")),
            Cut("const Effort& effort =", trend, forget={"*trend": [range(18, 19)]}),
            Return("const auto choose_len =", lambda s: trend(s) | hashing(s), forget=chosen_with_len),
            Loop("from += 1536)", lambda s: {"from": ULT(s["from"], 1 << 26)}, up("from")),
            Loop("open_from = from; from + 8 < r->len;)", searching, up("from")),
            Cut("Chunk c(*r, from, is_thin", planned, forget={"is_thin": 1, "is_probe": 1, "step": 4}),
            Cut("trend.walks = c.end - c.start == len &&", found),
            Cut("const uint32_t open_len =", lambda s: chosen(s, self.is_chosen), note=lambda s: {"all": s["chosen"]}),
            Cut("if (has_second) {", trend, forget={"open": 4, "*trend": [range(15, 16)]}),
            Loop("while (chosen > 1 &&", lambda s: {"fewer": ULE(s["chosen"], s["all"])}, lambda s: s["chosen"]),
            Cut("size_t spans = kChosenSpans", lambda s: chosen(s, is_near) | opened(s) | trend(s)),
            Cut("if (chosen) {", final, cases=lists, forget={"spans": 8, "chosen": 8, "sooner": 8}),
            Cut("if (effort.is_hasty) {", lambda s: found(s) | {"sampled_at": UGE(s["sampled_at"], 256)}),
            Cut("const bool has_words =", trend, forget={"*trend": [range(15, 20)]}),
            Cut("if (trend.idle && !is_thin", forget={"*trend": [range(4, 8, 4)]}),
        ]


BEFORE = BitVecVal(-1, 32)
STEPS = {Extend: 1, Rank: 1, Pick: 3, PickAny: 1, ExchangeLong: 1, ExchangeShort: 1, Filter: 2, Compare: 4, Span: 2}
STEPS |= {Choose: 2, StartSooner: 1, OpenLen: 1, ListOpen: 3, Rejoin: 1, FindPeriod: 1, Walk: 2, Hurry: 1}
STEPS |= {PreferRepeats: 1, Number: 2, Emit: 1, Count: 1, Settle: 1, BitsPerLiteral: 1}
STEPS |= {Chunk: 1, ChooseLen: 1, Index: 1, Search: 1}


def steps(world, module, namespace):
    """By symbol."""
    for step, count in STEPS.items():
        name = f"{len(step.__name__)}{step.__name__}"
        found = sorted(filter(re.compile(rf"_ZN3bun11zstd_stages\d+{namespace}L?{name}(I|E|C2)").match, module.bodies))
        assert len(found) == count
        yield from ((it, step(world, module.function(it))) for it in found)


def kernel(arch, namespace, kind, instance, case):
    modules = stages(f"{arch}-checks-on")
    world = Memory(modules[1], namespace, kind.view, kind not in (Chunk, ChooseLen, Index, Search))
    all_ = dict(steps(world, modules[1], namespace))
    name, step = [it for it in all_.items() if type(it[1]) is kind][instance]
    contracts = {name: it.call for name, it in takewhile(lambda it: it[1] is not step, all_.items())}
    return highway.kernel(
        modules, name, *step.specification(case), contracts=contracts, masks_hide=True, **step.options
    )


def wrapper(arch, namespace, best, name):
    modules, (len_, start, *lens) = stages(f"{arch}-checks-on"), BitVecs("len start len0 len1", 64)
    vecs = [highway.Vec("scratch", 4, False)] + [highway.Vec("sequences", 12), highway.Vec("literals", 1)] * (
        name == "search"
    )
    view = {it: partial(Partial, 0, 1024, 0) for it in ("sequences", "literals")} | {"input": partial(Hostile, 0, len_)}
    view |= {f"table{at}": partial(Hostile, 0, 4 * it, True) for at, it in enumerate(lens)}
    view |= {it.name: lambda it=it: it.part for it in vecs}
    logs = [resized(63 - zeros_in_front(bits_of(it)[::-1])) for it in lens]
    w = Memory(
        modules[1], namespace, view, len=resized(len_), first=resized([len_, start][name == "search"]), logs=logs
    )
    parts, repeats = w.parts, highway.noise("repeats", 12, 4, True)
    invariant = lambda s: reduce(or_, (it.invariant(s) for it in vecs)) | is_trend(s, parts["trend"])

    def enter(s):
        s.ghosts |= {it: Value.zero(4) for it in w.ghosts}
        for it in vecs:
            s.set_field(it.struct, "start", s.point(Pointer(it.part.region, it.part.start, 0)).term)
        tables = parts["table0"], lens[0], parts["table1"], lens[1]
        found = [parts["counts"], repeats, parts["trend"]] * (name == "search")
        s.call(
            parts["input"],
            len_,
            w.index,
            w.max_distance,
            parts["efforts"],
            *tables,
            start,
            *(it.struct for it in vecs),
            *found,
        )
        facts = {"tables": And([ULT(it, 1 << 54) for it in lens]), "efforts": has_flags(s, parts["efforts"])}
        return facts | invariant(s)

    contracts = {name: it.call for name, it in steps(w, modules[1], namespace)}
    all_ = [*parts.values(), repeats, *(it.struct for it in vecs)]
    return highway.kernel(modules, name, all_, enter, [], invariant, best, contracts)


def unknown_trend(arch, namespace):
    modules = stages(f"{arch}-checks-on")
    trend = Memory(modules[1], namespace, {}).parts["trend"]
    return highway.kernel(modules, "unknown", [trend], lambda s: s.call(trend) or {}, [], lambda s: is_trend(s, trend))


def functions():
    for (_, arch, best), namespace in zip(highway.TARGETS, ["N_AVX2", "N_SSSE3", "N_NEON_WITHOUT_AES"]):
        yield from ((f"{it}/{namespace}", partial(wrapper, arch, namespace, best, it)) for it in ("index", "search"))
        yield f"unknown/{namespace}", partial(unknown_trend, arch, namespace)
        for step, count in STEPS.items():
            for instance, case in product(range(count), step.cases):
                name = "/".join(map(str, [step.__name__, instance, *case.values(), namespace]))
                yield name, partial(kernel, arch, namespace, step, instance, case)


def replayed(seed):
    """Records, for all kinds of efforts and trends."""
    rng = Random(seed)
    words = [rng.randbytes(rng.choice([3, 5, 9, 14, 40, 70])) for _ in range(12)]
    text = b"".join(rng.choice(words) + rng.randbytes(rng.choice([0, 0, 1, 2, 45])) for _ in range(300))
    effort = pack("<6B5H", seed % 5 == 4, seed % 4 == 2, seed % 2, 4 + seed % 5, seed % 3, 20, 100, 60 * (seed % 5), 50, 20, 300)
    flags = seed % 8 == 2, seed % 4 == 1, seed % 5 > 2, 0, seed > 9, seed % 6 > 3
    trend = pack("<IIIH8B2x", [~0 % (1 << 32), 9, 99][seed % 3], 0, 1 << 20, 48, 0, *flags, 96)
    return bytes(4 * (768 + SCRATCH_LEN)) + 2 * effort + trend + bytes(4600) + text[:900]


def replay(arch, namespace):
    modules = stages(arch)
    all_ = steps(Memory(modules[1], namespace, {}), modules[1], namespace)
    assembly = reduce(or_, (it.options.get("assembly", {}) for _, it in all_))
    return highway.kernel(modules, "replay", [], None, [], None, assembly=assembly)


def replays():
    for arch, namespace in [("x64-checks-on", "N_AVX2"), ("arm64-checks-on", "N_NEON_WITHOUT_AES")]:
        yield f"replay/{arch}", partial(replay, arch, namespace), replayed
