"""`src/highway/zstd.rs` and a part of `src/highway/zstd_stages.rs`, with their kernels."""

from functools import cache, reduce
from itertools import accumulate
from operator import eq, or_

from z3 import (
    And,
    BitVec,
    BitVecs,
    BitVecVal,
    Bool,
    Concat,
    Extract,
    If,
    Implies,
    LShR,
    Not,
    Or,
    UGE,
    UGT,
    ULE,
    ULT,
    URem,
    ZeroExt,
)

from prover.ir.engine import Cut, Loop, Note, NthLoop
from prover.ir.memory import Bytes, Cells, ForAll, Partial, Pointers, Region, Struct, Unknown, word
from prover.ir.semantics import bits_of, undefined, wrapped, zeros_in_front
from prover.ir.staged import resized
from prover.values import Value, formula, select

from . import highway
from .highway import AVX2, AVX3_DL, SSSE3, all_, bytes_, get, noise, result

SEARCHER = "bytes: &[u8], index: u32, max_distance: u32, efforts: &[Effort; 2], a: &mut [u32], b: &mut [u32]"
SEARCHER += ", start: usize, scratch: &mut Vec<u32>"
FOUND = "sequences: &mut Vec<[u8; 12]>, literals: &mut Vec<u8>, counts: &mut [u32; 256], repeats: &mut [u32; 3]"
NEW = "Searcher { bytes, index, max_distance, efforts, tables: [a, b], scratch }"
STAGES = {
    "index": f"({SEARCHER}) -> bool {{ {NEW}.index(start).is_some() }}",
    "search": f"({SEARCHER}, {FOUND}, trend: &mut Trend) -> usize {{ {NEW}"
    ".search(start, &mut Found { sequences, literals, counts, repeats, trend }).unwrap_or(0) }",
    "unknown": "(it: &mut Trend) { *it = Trend::UNKNOWN }",
    "estimate_counts": "(a: &[u8], b: u32, c: &mut [u32; 256]) -> bool { estimate_counts(a, b, c).is_some() }",
    "estimate_cost": "(a: &[u32; 64]) -> Option<usize> { estimate_cost(a) }",
    "write_literals": "(a: &[u8], b: &[u64; 256], c: &mut [u8]) -> usize { write_literals(a, b, c).unwrap_or(0) }",
    "write_sequences": "(a: &Tables, b: &[[u8; 12]], c: &mut [u8], d: &mut Progress) -> usize"
    " { write_sequences(a, b, c, d) }",
    **{
        f"build_table_{it}": f"(a: &[u32; {it}], b: u32, c: usize, d: &mut [u16], e: &mut [[u8; 8]; {it}], f: &mut [u8; 96])"
        " -> usize { build_table(a, b, c, d, e, f).unwrap_or(0) }"
        for it in (16, 64)
    },
    "assign_codes": "(a: &[u32; 256], b: usize, c: u32, d: &mut [u64; 256], e: &mut [u8; 256], f: &mut [u16; 16])"
    " -> Option<u32> { assign_codes(a, b, c, d, e, f) }",
}
WIDE = {
    "write_codes": "(a: &[u8], b: &[u16; 256], c: &mut [u8]) -> u64 { write_codes(a, b, c).map_or(0, |it| it.len) }",
    "count_bytes": "(a: &[u8], b: u8) -> u32 { count_bytes(a).map_or(0, |it| it[b as usize]) }",
}
REPLAY = """
#[repr(C)]
struct Replay([u32; 256], [[u32; 256]; 2], [u32; SCRATCH_LEN], [Effort; 2], Trend, [[u8; 12]; 300], [u8; 1000], [u8; 900]);

#[unsafe(no_mangle)]
unsafe extern "C" fn prove_replay(Replay(counts, [a, b], scratch, efforts, trend, sequences, literals, bytes): &mut Replay) {
    unsafe fn vec<T>(it: &mut [T]) -> core::mem::ManuallyDrop<Vec<T>> {
        core::mem::ManuallyDrop::new(Vec::from_raw_parts(it.as_mut_ptr(), 0, it.len()))
    }
    let (scratch, sequences, literals) = (&mut *vec(scratch), &mut *vec(sequences), &mut *vec(literals));
    Searcher { bytes: &bytes[..200], index: 9000, max_distance: 800, efforts, tables: [a, b], scratch }.index(0);
    let mut found = Found { sequences, literals, counts, repeats: &mut [1, 4, 8], trend };
    Searcher { bytes, index: 9000, max_distance: 800, efforts, tables: [a, b], scratch }.search(200, &mut found);
}
"""
NAMESPACES = {AVX2: "N_AVX2", SSSE3: "N_SSSE3", 0: "N_NEON_WITHOUT_AES"}
FILL = {a: f"_ZN3bun11zstd_stages{len(b)}{b}L4FillERNS1_5CellsERKNS0_5CodesE" for a, b in NAMESPACES.items()}
COUNT_GROUPS = "_ZN3bun9N_AVX3_DLL11CountGroupsERNS0_3BinEPj"
nothing = lambda s: {}
up = lambda name: lambda s: ~s[name]


@cache
def stages(arch):
    return highway.modules(arch, "zstd_stages", STAGES, REPLAY)


@cache
def wide(arch):
    return highway.modules(arch, "zstd", WIDE)


def clean(*names):
    return lambda s: {it: ForAll(s.part(it), lambda _: True, is_clean=True) for it in names}


def estimate_counts(kernel, best):
    input_, counts = bytes_("input"), noise("counts", 1024, 4, True)
    is_near = lambda s: {"at": ULE(s["at"], input_.stop + 96)}
    cuts = [
        Cut("const size_t shift = weight > 1", clean("tables")),
        Loop("for (size_t turn = 0;", lambda s: is_near(s) | {"turn": Or(s["shift"] == 7, s["turn"] == 0)}, up("at")),
        Loop("for (; weight == 1 && at < len;", variant=up("at")),
        Cut("if (weight == 1 || Bits(", forget={"seen": 1, "largest": 4, "last_byte": 4}),
        Loop("for (at = 0; at < len; at += 64)", is_near, up("at")),
        Loop("for (uint64_t missed =", variant=lambda s: s["missed"]),
    ]
    enter = lambda s: s.call(input_, input_.stop, BitVec("log", 32), counts) or {}
    return kernel(
        "estimate_counts",
        [input_, counts],
        enter,
        cuts,
        nothing,
        variables={"tables": lambda: [Cells(0, 2048, 2, False)]},
    )


def estimate_cost(kernel, best):
    counts = noise("counts", 256, 4)
    return kernel("estimate_cost", [counts], lambda s: s.call(counts) or {}, [], nothing)


def write_literals(kernel, best):
    symbols, codes, out = bytes_("symbols"), noise("codes", 2048, 8), noise("out", BitVec("room", 64), 1, True)

    def sizes(s):
        each, last, share = s["each"], s["last"], s["share"]
        return {
            "each": And(ULE(each, symbols.stop), ULE(last, each), ULE(each - last, 3), 3 * each + last == symbols.stop),
            "share": And(UGE(share, 62), ULE(share, 1 << 16), ULE(4 * share + 6, out.stop)),
        }

    def fits(s, most):
        used = [s.offset(a, out) - s.offset(b, out) for a, b in zip(s.lanes("to", 8), s.lanes("starts", 8))]
        return {"to": And([ULE(it, most) for it in used]), "count": And([ULT(it, 8) for it in s.lanes("count", 8)])}

    def odd(s):
        left = {"left": And(ULE(s["whole"], s["left"]), ULE(s["left"], s["each"]))}
        return left | fits(s, 2 * (s["each"] - s["left"]))

    def groups(s):
        at = s["left"] + 5 * s["groups_left"]
        return {
            "at": And(s.offset("at", symbols) == at, s.offset("fourth", symbols) == at + 3 * s["each"]),
            "groups": ULE(s["groups_left"], s["groups"]),
        } | fits(s, s["share"] - 32 - 10 * s["groups_left"])

    def planned(s):
        groups = s["groups"]
        facts = {
            "groups": And(
                ULT(groups, 1 << 16), ULE(5 * groups, s["left"]), Or(groups == 0, ULE(10 * groups + 32, s["share"]))
            )
        }
        return facts | fits(s, s["share"] - 32 - 10 * groups)

    cuts = [
        Cut("const U64x4 starts =", sizes, forget=dict.fromkeys(["each", "last", "share"], 8)),
        Loop("left > whole; flush())", odd, lambda s: s["left"]),
        Loop(
            "while (left) {",
            lambda s: {"left": ULE(s["left"], s["last"])} | fits(s, s["share"] - 32),
            lambda s: s["left"],
        ),
        Cut("if (!groups)", planned, forget={"groups": 8}, note=lambda s: {"groups_left": s["groups"]}),
        Loop("at != end; flush())", groups, lambda s: s["groups_left"]),
        Note("at = Opaque(at - kGroup)", note=lambda s: {"groups_left": s["groups_left"] - 1}),
    ]
    enter = lambda s: s.call(symbols, symbols.stop, codes, out, out.stop) or {}
    postcondition = lambda s: {"len": ULE(s.result.term, out.stop)}
    return kernel("write_literals", [symbols, codes, out], enter, cuts * (best == AVX2), postcondition)


class States:
    """`Codes` and `Cells`."""

    def __init__(self, best, rows=Pointers, **options):
        self.shift = 4 if best else 6
        self.codes = Struct("codes", (32, 8, {"next": (0, 8), "ranges": (8, 8), "logs": (16, 12)}), {"logs": 4})
        self.next, self.ranges = noise("next", 4096, 2), noise("ranges", 768, 2)
        self.cells = Cells(6144, 3 * 4160 + 64, 1, False, name="cells", **options)
        self.rows = rows(768, self.cells, 6144, name="rows", **options)
        self.parts, self.logs = [self.codes, self.next, self.ranges], [
            BitVec(f"codes.logs[{it}]", 32) for it in range(3)
        ]

    def enter(self, s):
        s.set_field(self.codes, "next", self.next.region.anchor)
        s.set_field(self.codes, "ranges", self.ranges.region.anchor)

    def is_cell(self, kind, it):
        return And(LShR(it, select(kind, self.logs) + self.shift) == 1, ULE(it & (1 << self.shift) - 1, 9))

    def leads_on(self, s, row, cell, end):
        """To a cell in front of `end`."""
        start = self.rows.read(s, resized(row, 13) * 8)
        at = start.term + 2 * LShR(resized(cell, 64), self.cells.region.anchor + start.term & 31)
        next_ = Value.join(self.cells.read(s, resized(at, 14) + it) for it in range(2))
        is_in = And(ULT(at, end), ULT(at + 1, end))
        return And(Not(formula((start + next_).poison)), is_in, self.is_cell(LShR(row, 8), resized(next_.term)))


def fill(kernel, best):
    states, (row, cell) = States(best), BitVecs("row cell", 32)
    Region("all", states.rows, states.cells, align=8)
    offset = lambda s, name: s.offset(name, states.cells) - 6144
    leads_on = lambda s, rows, end: {"row": Implies(ULT(row, resized(rows)), states.leads_on(s, row, cell, end))}
    logs = lambda kinds: And([Or(ULE(kinds, at), ULE(it, 9)) for at, it in enumerate(states.logs)])

    def enter(s):
        states.enter(s)
        s.call(states.rows, states.codes)
        return {"any": And(ULT(row, 768), states.is_cell(LShR(row, 8), cell))}

    def kinds(s):
        facts = {"kind": And(ULE(s["kind"], 3), logs(s["kind"]), ULE(offset(s, "unused"), 4160 * s["kind"]))}
        return facts | leads_on(s, 256 * s["kind"], offset(s, "unused"))

    def filling(s):
        at = s.offset("__first", states.rows)
        return {"at": And(at & 7 == 0, ULE(at - 2048 * s["kind"], 2048))} | leads_on(
            s, LShR(at, 3), offset(s, "unused")
        )

    def codes(s):
        most = 4160 * s["kind"] + 33 + 31 * s["code"] + 4 * s["sum"]
        facts = {"code": And(ULE(s["code"], 64), ULE(s["sum"], resized(s["size"], 64)), ULE(offset(s, "unused"), most))}
        return facts | leads_on(s, 256 * s["kind"] + 256, offset(s, "unused"))

    def storing(s, done):
        is_it = row == resized(320 * s["kind"] + s["code"])
        holds = leads_on(s, 256 * s["kind"] + 256, If(is_it, offset(s, "unused"), offset(s, "start")))["row"]
        is_due = And(is_it, UGE(LShR(cell, s["bits"] + states.shift) - s["len"], resized(done)))
        return {"at": ULT(s["at"], 1024), "row": Or(is_due, holds)}

    cuts = [
        Loop("kind < 3; kind++)", kinds, up("kind")),
        Loop("for (; __first != __last; ++__first)", filling, lambda s: ~s.offset("__first", states.rows)),
        Loop("code < 64; code++)", codes, up("code")),
        Loop("at < once; at += 16)", lambda s: storing(s, s["at"]), up("at")),
        Loop("at < twice; at += 8)", lambda s: storing(s, s["once"] + 2 * s["at"]), up("at")),
    ]
    filled = lambda s: And(logs(BitVecVal(3, 8)), states.leads_on(s, row, cell, 3 * 4160))
    postcondition = lambda s: {"filled": Or(s.result.term == 0, filled(s))}
    return kernel(FILL[best], [*states.parts, states.rows, states.cells], enter, cuts, postcondition)


def write_sequences(kernel, best):
    class Rows(Pointers):
        def load(self, s, pointer, *rest):
            row = resized(LShR(self.index(pointer.offset), 3))
            cell = select(LShR(row, 8), list(map(resized, s.lanes("cells", cell_size))))
            is_due = And(is_filled, ULT(row, 768), states.is_cell(LShR(row, 8), cell))
            s.assume(Implies(is_due, states.leads_on(s, row, cell, 3 * 4160)))
            return super().load(s, pointer, *rest)

    def filled(s, _, arguments):
        """What `fill()` proves for any row and cell is used above."""
        s.require("arguments", And([s.offset(a.term, b) == 0 for a, b in zip(arguments, [states.rows, states.codes])]))
        s.memory |= {it: Unknown(it.name, None) for it in (states.rows, states.cells)}
        s.assume(Implies(is_filled, And([ULE(it, 9) for it in states.logs])))
        return wrapped(is_filled)

    states, is_filled, (count, room) = States(best, Rows, is_writable=False), Bool("is_filled"), BitVecs("count room", 64)
    sequences, out = noise("sequences", 12 * count), noise("out", room, 1, True)
    fields = {"position": (0, 8), "bits": (8, 8), "bit_count": (16, 4), "states": (20, 12)}
    progress = Struct("progress", (32, 8, fields), {"states": 4}, True)
    batch = Cells(0, 4 * (3 * 72 + 3 * 64), 4, False)

    def enter(s):
        states.enter(s)
        s.call(states.codes, sequences, count, out, room, progress)
        return {"count": ULT(count, 1 << 52)}

    def leaves(s, bits):
        """Room for so many, and for the last store."""
        to = s.offset("to", out)
        return {"to": And(ULT(s["bit_count"], 8), ULE(to, room), ULE(8 * to + s["bit_count"] + bits + 57, 8 * room))}

    cell_size = 4 if best else 8

    def cells(s):
        all_ = enumerate(s.lanes("cells", cell_size))
        return {"cells": And([And(ULT(b, 1 << 16), states.is_cell(BitVecVal(a, 8), resized(b))) for a, b in all_])}

    def filed(s, first, is_count):
        """The states from `first` on, and what is to be written."""
        is_in = lambda it: Or(UGE(it, 216), *(And(UGE(it - at, first), ULE(it - at, 64)) for at in (0, 72, 144)))
        holds = lambda at, it: If(ULT(at, 216), ULE(it & 15, 9), Or(UGE(at, 280), is_count(at - 216, it)))
        return all_(s, batch, is_in, holds)

    def batches(s):
        facts = {"left": And(ULE(s["left"], count), ULE(s["has_pending"], 1), Or(s["each"] == 0, s["each"] == 56))}
        facts["to"] = And(ULT(s["bit_count"], 8), ULE(s.offset("to", out), room))
        facts["room"] = Or(s["has_pending"] == 0, leaves(s, 64 * s["each"])["to"])
        return facts | cells(s) | filed(s, 65, lambda _, it: ULE(it, resized(s["each"])))

    def stepping(s, ahead):
        group = LShR(s.offset("group", batch), 2)
        facts = {
            "group": And(s.offset("group", batch) & 31 == 0, ULE(group, 64), ULE(ahead, 8), ULE(group + ahead, 64))
        }
        facts["from"] = s.offset("from", sequences) == 12 * (s["left"] - 64 + group)
        facts |= filed(s, resized(group + ahead), lambda _, it: ULE(it, 56))
        return facts | cells(s) | leaves(s, 56 * (group + ahead) + 96 * 64)

    def joining(s):
        is_less = lambda number, it: Or(UGE(number, resized(s["at"])), ULE(it, select(number & 7, s.lanes("most", 4))))
        return {"at": And(s["at"] & 7 == 0, ULE(s["at"], 64))} | filed(s, 0, is_less)

    def flushing(s):
        facts = {"at": And(ULE(s["at"], 64), ULT(s["bit_count"], 8), ULE(s.offset("to", out), room))}
        return facts | {"to": Or(s["at"] == 0, leaves(s, If(s["each"] == 0, 0, 56 * s["at"]))["to"])}

    cuts = [
        Note("bool has_pending = false;", note=lambda s: {"each": BitVecVal(0, 64)}),
        Loop("left -= kBatch, has_pending = true)", batches, lambda s: s["left"], defined=["cells"]),
        Loop("group != batch;)", lambda s: stepping(s, word(0)), lambda s: s.offset("group", batch), defined=["cells"]),
        Loop("for (size_t i = 8; i--;)", lambda s: stepping(s, s["i"]), lambda s: s["i"], defined=["cells"]),
        Loop("at < kBatch; at += 8)", joining, up("at"), defined=["most"]),
        Note("if (HWY_UNLIKELY(Signs(most > 56)))", note=lambda s: {"each": BitVecVal(56, 64)}),
        Loop("at = kBatch; at--;)", lambda s: {"at": ULE(s["at"], 64)} | leaves(s, 96 * s["at"]), lambda s: s["at"]),
        Note("for (size_t at = kBatch; at--;)", note=lambda s: {"each": BitVecVal(0, 64)}),
        Loop("kBatch : 0; at--;)", flushing, lambda s: s["at"]),
    ]
    if not best:
        fits = lambda s, due: And(ULT(s["bit_count"], 8), ULE(s.offset("to", out), room - 32 * due), ULE(32 * due, room))
        some = lambda s: {"left": ULE(s["left"], count), "to": fits(s, word(0))} | cells(s)

        def each(s):
            facts = {"from": s.offset("from", sequences) == 12 * (s["left"] + s["due"]), "due": ULE(s["due"], s["some"])}
            return facts | {"to": fits(s, s["due"])} | cells(s)

        cuts = [
            Loop("for (size_t some;", some, lambda s: s["left"], defined=["cells"]),
            Note("left -= some;", note=lambda s: {"due": s["some"]}),
            Loop("from != end;)", each, lambda s: s["due"], defined=["cells"]),
            Note("const uint64_t extra_count =", note=lambda s: {"due": s["due"] - 1}),
        ]
    variables = {"WriteSequences.all": lambda: [states.rows, states.cells], "batch": lambda: [batch]}

    def postcondition(s):
        is_in = And(ULE(s.field(progress, "position"), room), ULT(s.field(progress, "bit_count"), 8))
        return {"left": ULE(s.result.term, count), "progress": Or(s.result.term == count, is_in)}

    parts, cuts = [*states.parts, sequences, out, progress], cuts * (best != SSSE3)
    return kernel(
        "write_sequences", parts, enter, cuts, postcondition, contracts={FILL[best]: filled}, variables=variables
    )


def assign_codes(kernel, best):
    counts, codes, per_len = noise("counts", 1024, 4), noise("codes", 2048, 8, True), noise("per_len", 32, 2, True)
    lens, used = Region("lens", Cells(0, 256, 1)).parts[0], BitVec("used", 64)
    shares, lacks, whole = Cells(0, 512, 2, False), Cells(0, 512, 2, False), resized(used + 15 & -16)
    at = lambda step: lambda s: {"at": And(s["at"] & step - 1 == 0, ULT(s["at"], used + step))}
    left = lambda s: {"left": ULE(s["left"], 4096)}

    def lists(s, count, most, is_next=lambda _: False):
        is_share = lambda at, it: And(ULE(it, most(at)), Implies(Or(get(s, lacks, at) != 127, is_next(at)), it != 0))
        is_lack = lambda at, it: Or(it == 127, ULT(it, If(most(at) == 2048, BitVecVal(16, 32), 127)))
        is_in = lambda it: ULT(it, count)
        return all_(s, shares, is_in, is_share) | all_(s, lacks, is_in, is_lack)

    def noted(s, count, most):
        is_next = lambda it: LShR(s["next"], resized(it, 256)) & 1 == 1
        return {"next": LShR(s["next"], resized(count, 256)) == 0} | lists(s, whole, most, is_next)

    at_first, later = lambda _: BitVecVal(2048, 32), lambda _: BitVecVal(8192, 32)
    tops = lambda s: {"left": s["left"] <= 4096, "top": ULT(s["top"], 1 << 14)} | lists(
        s, If(s["left"] < 0, 0, whole), at_first
    )
    steps = lambda s: {
        "step": And(ULE(resized(s["taken"]), s["left"]), ULE(s["step"], 8), ULE(s["granted"], 16 - 2 * s["step"]))
    }
    doubling = lambda s: at(16)(s) | noted(
        s, s["at"], lambda it: If(ULT(it, resized(s["at"])), later(it), at_first(it))
    )
    is_part = lambda s: {"symbols": s["symbols"] & ~resized(LShR(s["next"], resized(s["at"], 256)), 64) == 0}

    def looking(s):
        numbers = And([it == resized(s["at"], 16) + lane for lane, it in enumerate(s.lanes("symbols", 2))])
        fits = lambda it: And(ULT(it, whole), ULT(get(s, shares, it) - 1, s["left"]))
        firsts = [Or(UGE(it, 127 << 8), fits(resized(it & 255))) for it in s.lanes("first", 2)]
        return {"symbols": numbers, "first": And(firsts)} | at(16)(s)

    in_order = iter(range(9))
    loop = lambda step, more=nothing, **it: NthLoop(
        "at < used; at += ", lambda s: at(step)(s) | more(s), up("at"), **it, number=next(in_order)
    )
    cuts = [
        loop(8),
        Loop("left < 0; top += kSteps / 2)", tops, up("top")),
        loop(16, lambda s: lists(s, resized(s["at"]), at_first)),
        Loop("step; step /= 2)", steps, lambda s: s["step"]),
        loop(16, defined=["wanted"]),
        loop(16, doubling, forget={"next": 32}, defined=["next"]),
        loop(64, lambda s: left(s) | noted(s, whole, later)),
        Loop("symbols && left;", lambda s: left(s) | is_part(s) | noted(s, whole, later), lambda s: s["symbols"]),
        Loop("while (left) {", lambda s: left(s) | lists(s, whole, later), lambda s: s["left"]),
        loop(16, looking, forget={"first": 2, "symbols": 2}, defined=["first"]),
        loop(16, lambda s: all_(s, lens, lambda _: True, lambda _, it: ULT(it, 16))),
        Loop(
            "len; len--)", lambda s: {"len": And(ULE(s["len"], s["limit"]), ULE(s["longest"], 12))}, lambda s: s["len"]
        ),
        loop(64),
        loop(64),
        Loop("~with_len(at, 0); symbols;", variant=lambda s: s["symbols"]),
    ]
    enter = lambda s: s.call(counts, used, BitVec("limit", 32), codes, lens, per_len) or {}
    variables = {"shares": lambda: [shares], "lacks": lambda: [lacks]}
    return kernel("assign_codes", [counts, codes, lens, per_len], enter, cuts, nothing, variables=variables)


def build_table(count, kernel, best):
    counts, (len_, first) = Struct("counts", (4 * count, 4, {"it": (0, 4 * count)}), {"it": 4}), BitVecs(
        "len first", 64
    )
    states, transforms, out = (
        noise("states", 2 * len_, 2, True),
        noise("to", 8 * count, 1, True),
        noise("out", 96, 1, True),
    )
    starts, ends, sorted_ = Cells(0, 256, 4, False), Cells(0, 256, 4, False), Cells(0, 544, 1, False)
    # Ghosts: a state of its own for each entry of `sorted` that is still due, and the other way round.
    slots, owners = (Region(it, Cells(0, 1024, 2)).parts[0] for it in ("slots", "owners"))
    joined, zero = lambda terms: Concat(terms[::-1]), BitVecVal(0, 32)

    def enter(s):
        s.call(counts, BitVec("log", 32), first, states, len_, transforms, out)
        return reduce(or_, (all_(s, it, lambda _: True, eq) for it in (slots, owners)), {"len": ULT(len_, 1 << 54)})

    def present(s):
        bits = [(LShR(s["present"], at) & 1 == 1) == (it != 0) for at, it in enumerate(Value(counts.initial).lanes(4))]
        return {"present": And(*bits, ULE(s["used"], count), LShR(s["present"], resized(s["used"], 64)) == 0)}

    def shared(s, done, most):
        is_present = lambda at: LShR(s["all"], at) & 1 == 1
        holds = lambda at, it: And(Not(formula(it.poison)), ULE(it.term, most), (it.term != 0) == is_present(at))
        return {"shares": And([Or(ULE(done, a), holds(a, b)) for a, b in enumerate(s.value("shares").split(4))])}

    def largest(s, done, name="largest"):
        lanes = s.lanes(name, 4)
        is_share = lambda it: And(ULT(resized(it & 63, 64), done), select(it & 63, s.lanes("shares", 4)) == LShR(it, 6))
        is_most = [ULE(it, LShR(lanes[at % len(lanes)], 6)) for at, it in enumerate(shares(s, done))]
        return {"largest": And([If(done == 0, it == 0, is_share(it)) for it in lanes] + is_most)}

    whole = lambda s: resized(s["used"] + 7 & -8, 64)
    shares = lambda s, done: [If(UGT(done, at), it, 0) for at, it in enumerate(s.lanes("shares", 4))]

    def sharing(s):
        sums = And([it == sum(shares(s, s["at"])[lane::8]) for lane, it in enumerate(s.lanes("sums", 4))])
        return {"sums": sums, "at": ULE(s["at"], whole(s))} | shared(s, s["at"], 1023) | largest(s, s["at"])

    def adds_up(s, to):
        before = s.lanes("before", 4)
        steps = [a + b == c for a, b, c in zip(before, shares(s, whole(s)), before[1:])]
        bounds = {f"before {at}": ULE(it, 2047 * at) for at, it in enumerate(before)}
        return {"before": And(steps), "sum": to == before[64]} | bounds

    def adjusted(s):
        bounds = [ULE(it, s["size"]) for it in s.lanes("before", 4)[::-1]]
        return shared(s, whole(s), 2047) | adds_up(s, s["size"] + 0) | dict(enumerate(bounds))

    def gaps(s):
        before, next_ = s.lanes("before", 4), lambda at: zeros_in_front(bits_of(s["all"] & -1 << at))
        return {at: before[at] == select(next_(at), before) for at in reversed(range(64))}

    def has_room(s, symbol, slot, limit):
        end = ends.read(s, resized(symbol, 8) * 4)
        is_in = And(ULE(get(s, starts, symbol), slot), ULT(slot, end.term), ULE(end.term, s["size"]))
        return And(ULT(symbol, limit), Not(formula(end.poison)), is_in)

    def sorting(s, more=zero, symbol=None):
        limit = resized(s["expected"]) if symbol is None else symbol
        holds = lambda at, it: If(ULT(at, s["total"]), has_room(s, it, at, limit), it == limit)
        return all_(s, sorted_, lambda it: ULT(it, s["total"] + more), holds)

    def describing(s):
        expected = s["expected"]
        return (
            {
                "present": And(s["present"] == s["all"] & -1 << expected, ULE(expected, 64)),
                "total": select(expected, s.lanes("before", 4)) == s["total"],
                "bit_count": ULE(s["bit_count"], 4 + 11 * resized(expected)),
            }
            | sorting(s)
            | clean("starts")(s)
        )

    def fits(s):
        before, symbol = s.lanes("before", 4), s["symbol"]
        facts = [resized(zeros_in_front(bits_of(s["present"]))) == symbol, ULT(symbol, 64)]
        facts += [select(symbol, before) == s["total"], select(symbol + 1, before) == s["total"] + s["share"]]
        return dict(enumerate(facts + [And(ULT(s["share"] - 1, s["size"]), ULE(s["total"], s["size"] - s["share"]))]))

    def spreading(s, more):
        size, done = s["size"], s["low"] - s["size"]
        turn = lambda it: it * s["step"] & size - 1
        is_due = lambda it: And(ULT(it, size), UGE(turn(it), done + more), ULT(turn(it), size - done))
        holds = lambda at, slot: And(has_room(s, get(s, sorted_, at), slot, 64), get(s, owners, slot) == at)
        facts = {"low": And(s["high"] == 2 * size - 1 - done, ULE(done + more, LShR(size, 1)), ULT(s["at"], size))}
        return facts | {"at": turn(s["at"]) == done} | all_(s, slots, is_due, holds) | clean("starts")(s)

    def take(s, at, taken):
        """The one whose state is taken gets the one that is free now."""
        free, taken = get(s, slots, at), taken(get(s, sorted_, at))
        other = get(s, owners, taken)
        loses = And(get(s, slots, other) == taken, get(s, sorted_, other) == get(s, sorted_, at))
        for part, index, it in [(slots, other, If(loses, free, get(s, slots, other))), (owners, free, other)]:
            s.store(Value.of(part.region.anchor + 2 * resized(index & 511, 64)), Value.of(resized(it, 16)), 1)
        return {}

    is_full = lambda s: {"total": s["total"] == s["size"]}
    moved = lambda s: [b + If(ULT(s["most"] & 63, a), s["left"], 0) for a, b in enumerate(s.lanes("before", 4))]
    vectors, eights = dict.fromkeys(["shares", "sums", "largest"], 4), lambda s: [
        s["at"] == it for it in range(0, count + 8, 8)
    ]
    cuts = [
        Cut("sums = 0;", present, forget={"present": 8, "used": 4, "scale": 4}, note=lambda s: {"all": s["present"]}),
        Loop("at < used; at += 8)", sharing, up("at"), eights, vectors, ["sums", "largest"]),
        Note("at < used; at += 8)", note=lambda s: {"before": BitVecVal(0, 65 * 32)}),
        Cut(
            "const int32_t left =",
            lambda s: shared(s, whole(s), 1023) | largest(s, whole(s)) | adds_up(s, sum(s.lanes("sums", 4))),
            forget=vectors | {"before": 4},
        ),
        Cut(
            "if (-left >= most >> 7",
            lambda s: {"left": s["left"] + s.lanes("before", 4)[64] == s["size"]} | largest(s, whole(s), "most"),
            forget={"left": 4, "most": 4},
        ),
        Note("shares[most % 64] += left;", note=lambda s: {"before": joined(moved(s))}),
        Cut("uint64_t bits = log - 5;", adjusted, forget={"shares": 4, "before": 4}, lemmas=gaps),
        Loop("present; present &= present - 1)", describing, lambda s: s["present"]),
        Cut("const uint32_t remaining =", fits, forget={"share": 4, "symbol": 4}, defined=["share", "symbol"]),
        Loop(
            "Store(sorted + total + filled,",
            lambda s: {"filled": ULT(s["filled"], s["share"])} | sorting(s, s["filled"], s["symbol"]),
            up("filled"),
        ),
        NthLoop("at < used; at += 8)", lambda s: {"at": ULE(s["at"], whole(s))} | is_full(s), up("at"), eights),
        Cut("const uint32_t step =", cases=lambda s: [s["log"] == it for it in range(5, 10)], keeps_cases=True),
        Loop("low < high; low++, high--)", lambda s: spreading(s, 0), up("low")),
        Note("]++] = low;", note=lambda s: take(s, s["at"], lambda it: get(s, starts, it))),
        Cut("at = (at + back) & (size - 1);", lambda s: spreading(s, 1)),
        Note("]]] = high;", note=lambda s: take(s, s["size"] - s["at"], lambda it: get(s, ends, it) - 1)),
    ]
    cuts[1].note = lambda s: {"before": joined(list(accumulate(shares(s, s["at"]), initial=zero)))}
    parts, variables = [counts, states, transforms, out, slots, owners], dict(starts=starts, ends=ends, sorted=sorted_)
    variables = {name: lambda it=it: [it] for name, it in variables.items()}
    return kernel(
        f"build_table_{count}", parts, enter, cuts, lambda s: {"len": ULE(s.result.term, 96)}, variables=variables
    )


def build_table_16(*given):
    return build_table(16, *given)


def build_table_64(*given):
    return build_table(64, *given)


def write_codes(kernel, best):
    symbols, codes, out = bytes_("symbols"), noise("codes", 512, 2), noise("out", BitVec("room", 64), 1, True)

    def invariant(s):
        count, taken = s["count"], s["taken"]
        return {
            "taken": taken == (count - 1 & 63) + 1,
            "count": ULE(count, symbols.stop),
            "to": ULE(s.offset("to", out), out.stop),
        }

    cuts = [Loop("count -= taken, taken = 64)", invariant, lambda s: s["count"])]
    enter = lambda s: s.call(symbols, symbols.stop, codes, out, out.stop) or {}
    return kernel("write_codes", [symbols, codes, out], enter, cuts, lambda s: {"len": ULE(s.result.term, out.stop)})


class Bin:
    def __init__(self, at):
        self.bytes, self.rest = Partial(at, at + 4096, at, f"bytes{at}"), Bytes(at + 4096, undefined(320), True)

    def renew(self, s):
        numbers = [Value.of(s.fresh("number", 64)) for _ in range(33)]
        s.end([self.rest])
        s.memory |= {
            self.bytes: Unknown("", None),
            self.rest: Value.join([numbers[0], undefined(56), *numbers[1:]]).bytes,
        }

    def has(self, s, most, len_=None, filled=None):
        rest = Value(s.memory[self.rest])
        len_ = rest[:8].term if len_ is None else len_
        return {
            self.rest.name: And(Not(formula((rest[:8] + rest[64:]).poison)), ULT(len_, most)),
            self.bytes.name: ForAll(self.bytes, lambda at: at < self.bytes.start + (filled or len_)),
        }


def count_groups(kernel, best):
    bin_, counts, left = Bin(0), noise("counts", 256, 1, True), lambda s: s["end"] - s["group"]
    groups = lambda s: {"group": And(left(s) & 127 == 0, ULE(left(s), s["end"] - s["bin"]))}
    cuts = [Loop("group != end; group += kGroup)", groups, left, defined=["0", "sixteens"])]
    parts = [*Region("bin", bin_.bytes, bin_.rest, align=64).parts, counts]
    enter = lambda s: bin_.renew(s) or s.call(bin_.bytes, counts) or bin_.has(s, 30 * 128)
    return kernel(COUNT_GROUPS, parts, enter, cuts, lambda s: bin_.has(s, 128, filled=128))


def count_bytes(kernel, best):
    input_, bins = bytes_("input"), [Bin(4416 * it) for it in range(4)]

    def counted(s, _, arguments):
        """As `count_groups()` proves."""
        [bin_] = [it for it in bins if it.bytes.start == s.offset(arguments[0].term, it.bytes).as_long()]
        s.run.require_all(s, "precondition", lambda s: bin_.has(s, 30 * 128))
        s.require("the counts are initialized", Not(formula(s.load(arguments[1], 256, 1).poison)))
        s.store(arguments[1], Value.of(s.fresh("counts", 8 * 256)), 1)
        bin_.renew(s)
        s.run.assume_all(s, lambda s: bin_.has(s, 128, filled=128))

    def batches(s):
        facts = {"bytes": And(s.offset("bytes", input_) == input_.stop - s["len"], ULE(s["len"], input_.stop))}
        return reduce(or_, (it.has(s, 128) for it in bins), facts)

    def sorting(s):
        lens = [s.offset(a, b.bytes) - b.bytes.start for a, b in zip(s.lanes("ends", 8), bins)]
        facts = {"i": And(s["i"] & 63 == 0, ULE(s["i"], s["whole"]))}
        return reduce(or_, (a.has(s, 128 + s["i"], b) for a, b in zip(bins, lens)), facts)

    cuts = [Loop("const size_t batch =", batches, lambda s: s["len"]), Loop("i < whole; i += 64)", sorting, up("i"))]
    options = dict(
        variables={"bins": lambda: [a for it in bins for a in (it.bytes, it.rest)]}, contracts={COUNT_GROUPS: counted}
    )
    return kernel(
        "count_bytes",
        [input_],
        lambda s: s.call(input_, input_.stop, BitVec("byte", 8)) or {},
        cuts,
        nothing,
        **options,
    )


def functions():
    yield from highway.for_targets(
        stages,
        [estimate_counts, estimate_cost, write_literals, write_sequences, assign_codes, build_table_16, build_table_64],
    )
    yield from highway.for_targets(stages, [fill], highway.TARGETS[::2])
    yield from highway.for_targets(wide, [write_codes, count_groups, count_bytes], [("avx512", "x64", AVX3_DL)])
