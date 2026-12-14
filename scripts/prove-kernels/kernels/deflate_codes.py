"""`Dynamic` in `src/highway/deflate.rs`, with its kernels."""

from functools import reduce
from itertools import accumulate
from operator import add, or_
from random import Random
from struct import pack

from z3 import And, BitVec, BitVecVal, Concat, If, Implies, LShR, Not, Or, UGE, UGT, ULE, ULT, simplify

from prover.ir.engine import Cut, Loop, Note, NthLoop
from prover.ir.memory import Bytes, Cells, Hostile, Partial, Region, Struct, Written
from prover.ir.semantics import bits_of, zeros_in_front
from prover.ir.staged import resized
from prover.values import Value

from . import highway
from .deflate import modules
from .highway import AVX2, SSSE3, all_, get, is_defined, noise

SIZE, ALL = 3108, 1 << 14
up, below = lambda name: lambda s: ~s[name], lambda count: lambda it: ULT(it, resized(count))
share = lambda len_: LShR(BitVecVal(ALL, 32), len_)


class Code:
    def __init__(self, number, count, most, longest, lanes, is_initialized=True):
        """For `count` symbols, of which the first `most` may be used."""
        at, self.count, self.most, self.longest, self.lanes = number * SIZE, count, most, longest, lanes
        places = {"symbols": (0, 640), "lens": (640, 608), "unused": (1248, 608)}
        lists = [Cells(at + a, b, 2, is_initialized or None, name=f"{name}{number}") for name, (a, b) in places.items()]
        self.symbols, self.lens, self.unused = lists
        self.used = Bytes(at + SIZE - 4, Value.of(BitVec(f"used{number}", 32), not is_initialized), True)
        rest = lambda a, b: Hostile(a, b, True) if is_initialized else Partial(a, b, a)
        self.parts = [*lists, rest(at + 1856, at + 3072), rest(at + 3072, at + 3104), self.used]

    def symbol(self, s, number):
        return get(s, self.symbols, number + 16)

    def listed(self, s, count, also=lambda _: True, more=0):
        def holds(at, it):
            is_next = And(ULT(it, self.most), Or(at == 16, UGT(it, get(s, self.symbols, at - 1))), also(it))
            return If(ULT(at - 16, count), is_next, ULT(it, self.count))

        return all_(s, self.symbols, lambda it: ULT(it - 16, count + more), holds)

    def sized(self, s, count, whole, others):
        return all_(s, self.lens, below(whole), lambda a, b: If(ULT(a, count), ULT(b - 1, self.longest), b == others))

    def gaps(self, s, count):
        used, before = Value(s.memory[self.used]).term, lambda at: If(at == 0, -1, self.symbol(s, at - 1))
        holds = lambda at, it: it == If(ULT(at, used), self.symbol(s, at) - before(at) - 1, 0)
        return all_(s, self.unused, below(count), holds)

    def made(self, s):
        used = Value(s.memory[self.used]).term
        facts = {self.used.name: And(is_defined(s, self.used), ULE(used, self.most))} | self.listed(s, used, more=8)
        return facts | self.sized(s, used, used + self.lanes, 0)

    def invariant(self, s):
        whole = Value(s.memory[self.used]).term + self.lanes - 1 & -self.lanes
        return self.made(s) | (self.gaps(s, whole) if self.longest == 14 else {})


class Dynamic:
    def __init__(self, best, is_initialized=True):
        """If not, there is only the first code."""
        self.lanes = 16 if best == AVX2 else 8
        self.codes = [
            Code(a, *b, self.lanes, is_initialized) for a, b in enumerate([(288, 288, 14), (32, 32, 14), (24, 19, 7)])
        ]
        self.header = Hostile(3 * SIZE, 3 * SIZE + 896, True, name="header")
        parts = [*sum((it.parts for it in self.codes), []), self.header] if is_initialized else self.codes[0].parts
        self.parts = Region("dynamic", *parts, align=4).parts

    def invariant(self, s):
        return reduce(or_, (it.invariant(s) for it in self.codes))

    def code(self, s):
        return self.codes[simplify(s.offset("code", self.parts[0])).as_long() // SIZE]

    def both(self, kind, invariant):
        """The loop for literals and distances."""
        left = lambda s: s["__end2"] - s["__begin2"]
        cases = lambda s: [s.pointer(s["__begin2"]).offset == it for it in (0, 8, 16)]
        done = lambda s: invariant(s, 2 - resized(LShR(left(s), 3)))
        return Loop(f"for ({kind}* code : {{", done, left, cases, {"__begin2": 8}, keeps_cases=True)

    def precode_lens(self):
        invariant = lambda s: {"lens": And(ULT(s["i"], 32), ULT(s["lens"], 1 << 57))}
        return Loop("i < precode.used; i++)", invariant, up("i"), within="PrecodeLens")


def unmade(kernel, best):
    """It is all zeros, and those are fine."""
    plain, zeros = Region("plain", Cells(0, 3 * SIZE + 896, 1), align=4).parts[0], Dynamic(best)
    is_zero = lambda s, part: all_(s, part, lambda _: True, lambda _, it: it == 0)

    def enter(s):
        s.call(plain)
        s.memory |= {it.used: Value.zero(4).bytes for it in zeros.codes}
        return reduce(or_, (is_zero(s.copy(is_frozen=True), it) for it in zeros.parts if isinstance(it, Cells)))

    return kernel("unmade", [plain, *zeros.parts], enter, [], lambda s: is_zero(s, plain) | zeros.invariant(s))


def make(kernel, best, only=None):
    dynamic, frequencies = Dynamic(best, not only), Cells(0, 576 if only else 640, 2, is_writable=False)
    Region("frequencies", frequencies, align=2)
    names, lanes, code = "used ranks ideal fractions more".split(), dynamic.lanes, dynamic.code
    # A ghost: what share of all codes those in front of each take.
    before = Region("before", Cells(0, 2048, 4)).parts[0]
    len_, whole = lambda s: resized(s["len"]), lambda s: resized(s["len"]) + lanes - 1 & -lanes
    steps = lambda s, step=lanes: {"i": And(s["i"] & step - 1 == 0, ULT(s["i"], s["len"] + step))}
    signed = lambda it: it << 16 >> 16

    def occurs(s, symbol):
        start = s.pointer(s["frequencies"])
        return get(s, start.part, symbol + start.offset // 2) & 0x7FFF != 0

    def listing(s):
        at = s["at"]
        return {
            "first": And([it == resized(at, 16) for it in s.lanes("first", 2)]),
            "at": And(at & 7 == 0, ULE(at, code(s).count), ULE(s["len"], at), ULE(s["len"], code(s).most)),
        } | code(s).listed(s, len_(s), lambda it: And(ULT(it, resized(at)), occurs(s, it)))

    def listed(s):
        facts = {"len": And(ULT(s["len"] - 2, code(s).most - 1), Value(s.memory[code(s).used]).term == len_(s))}
        return facts | code(s).listed(s, len_(s), lambda it: Or(s["len"] == 2, occurs(s, it)), 8)

    def adding(s):
        holds = lambda at, it: And(ULT(it, 1 << 15), Or(s["len"] == 2, UGE(at, len_(s)), it != 0))
        total = And(ULE(s["total"], resized(s["i"]) << 15), Or(s["len"] == 2, s["i"] == 0, s["total"] != 0))
        return steps(s, 8) | {"total": total} | all_(s, s.part("used"), below(s["i"]), holds)

    def weighing(s):
        holds = lambda at, it: If(ULT(at, len_(s)), ULT(signed(it) + 3900, 3900 + 6200), signed(it) >= 32000)
        others = all_(s, s.part("fractions"), below(s["i"])) | all_(s, s.part("more"), below(s["i"]))
        return steps(s) | all_(s, s.part("ideal"), below(s["i"]), holds) | others

    def add_up(s, count, more=0):
        def holds(at, it):
            bits, longest = get(s, code(s).lens, at), code(s).longest
            is_len = If(ULT(at, len_(s)), ULT(bits - 1, longest), bits == longest)
            is_small = ULE(it, If(at == 0, 0, (at << 13) + more))
            return And(is_small, Or(at == count, And(is_len, get(s, before, at + 1) == it + share(bits))))

        return all_(s, before, below(count + 1), holds)

    def rounding(s):
        done, sums, longest = resized(s["i"]), s.lanes("exact", 4), code(s).longest
        saturated = [a == resized(If(ULT(b, 32767), b, 32767), 16) for a, b in zip(s.lanes("sum", 2), sums)]
        return (
            steps(s)
            | {
                "sum": And(*saturated, *(ULE(it, done << 10) for it in sums), sum(sums) == get(s, before, done)),
                "longest": Or(s["added"] < 7600, And([it * lanes == done << 14 - longest for it in sums])),
            }
            | code(s).sized(s, len_(s), done, longest)
            | add_up(s, done)
        )

    def note_shares(s):
        shares = [share(resized(it)) for it in s.lanes("some", 2)]
        sums = accumulate(shares, initial=get(s, before, resized(s["i"])))
        s.store(Value.of(before.region.anchor + 4 * s["i"]), Value.join(map(Value.of, sums)), 1)
        return {"exact": Concat(list(map(add, s.lanes("exact", 4), shares))[::-1])}

    def padding(s):
        each, last = ALL >> code(s).longest, whole(s)
        holds = lambda it: Or(ULT(last - it, len_(s)), get(s, before, last - it) + it * each == get(s, before, last))
        return {"exact": And([ULT(it, 32767) for it in s.lanes("exact", 4)])} | {it: holds(it) for it in range(lanes)}

    def shortening(s):
        facts = {"left": And(ULE(s["left"], ALL), get(s, before, len_(s)) + s["left"] == ALL, ULT(s["less"] - 1, ALL))}
        return facts | code(s).sized(s, len_(s), whole(s), code(s).longest) | add_up(s, len_(s), ALL - s["left"])

    def in_vain(s, at):
        """Up to there, all take more than is left, or half."""
        at, zeros = If(ULT(at, len_(s)), at, len_(s)), zeros_in_front(bits_of(s["left"])[::-1])
        log, taken = If(UGE(s["left"], 1 << 13), 13, 32 - zeros), get(s, before, at)
        holds = And(taken & (1 << log) - 1 == 0, UGE(taken, at << log))
        return Or(s["less"] != ALL, ULT(s["left"], s["at first"]), holds)

    def in_blocks(s):
        facts = {"first": And(s["first"] & 63 == 0, ULT(s["first"], s["len"] + 64), ULE(s["left"], s["at first"]))}
        return shortening(s) | facts | {"in vain": in_vain(s, resized(s["first"]))}

    def marked(s, end):
        first, lens = resized(s["first"]), shortening(s)[code(s).lens.name]
        is_next = lambda at: And(ULT(at - first, 64), LShR(s["next"], resized(at - first, 64)) & 1 == 1)
        fits = lambda at, it: And(ULT(at, len_(s)), UGE(it, 2), ULE(share(it), s["at first"]))
        [also] = all_(s, lens.part, is_next, fits).values()
        lens.holds = lambda at, holds=lens.holds: And(holds(at), also.holds(at))
        facts = {"next": LShR(s["next"], resized(whole(s), 64) - s["first"]) == 0, lens.part.name: lens}
        return shortening(s) | facts | {"in vain": Or(s["next"] != 0, in_vain(s, end))}

    def one_by_one(s):
        at = resized(s["i"])
        is_next = lambda it: And(ULT(it, len_(s)), UGE(a := get(s, code(s).lens, it), 2), ULE(share(a), s["left"]))
        found = accumulate((is_next(at + it) for it in range(lanes)), Or, initial=s["next"] != 0)
        return {a: Or(b, in_vain(s, at + a)) for a, b in enumerate(found)}

    def note_more(s):
        more, old = If(s["more'"] <= s["left"], s["more'"], 0), s.copy(is_frozen=True)
        start = resized(s.offset("shortened", code(s).lens) - code(s).lens.start, 11) * 2 + 4
        added = lambda it: Value.of(before.read(old, start + it).term + more)
        s.memory[before] = Written(s.content(before), start, -start, added, False)
        return {}

    def restart(s):
        s.store(Value.of(before.region.anchor), Value.zero(4), 1)
        return {"exact": BitVecVal(0, 32 * lanes)}

    by_lanes = lambda number, within, more, **it: NthLoop(
        "i < len; i += ", more, up("i"), within=within, number=number, **it
    )
    strides = lambda s: s["__end2"] - s["__begin2"]
    is_below = lambda s: ULE(s["below"], If(strides(s) == 8, 0, If(strides(s) == 4, BitVecVal(192, 32), 240)))
    marking = lambda s: steps(s) | {"block": ULE(s["i"] - s["first"], 64)} | marked(s, resized(s["i"]))
    using = lambda s: {"less": ULE(s["left"], s["at first"])} | marked(s, resized(s["first"]) + 64)
    gaps = lambda s, done: or_(
        *(b.gaps(s, If(ULT(a, done), rounded(s, b), 0)) for a, b in enumerate(dynamic.codes[:2]))
    )
    rounded = lambda s, it: Value(s.memory[it.used]).term + lanes - 1 & -lanes
    cuts = [
        Loop("at < count; at += 8)", listing, up("at")),
        Cut("int32_t total = 0;", listed, forget={"len": 8}),
        by_lanes(0, "MakeCode", adding, defined=["total"]),
        Cut("auto least =", lambda s: {"all": And([ULT(it, 6200) for it in s.lanes("all", 2)])}, forget={"all": 2}),
        by_lanes(0, "ChooseLens", weighing, defined=["least"]),
        Loop("stride : {", lambda s: {"below": And(strides(s) & 3 == 0, ULE(strides(s), 8), is_below(s))}, strides),
        by_lanes(1, "ChooseLens", steps, defined="abc"),
        Loop("added += step;", lambda s: {"added": ULT(s["added"], 7600)}, up("added"), note=restart),
        by_lanes(2, "ChooseLens", rounding, forget={"sum": 2, "exact": 4}, defined=["sum"]),
        Note("sum = hn::SaturatedAdd(sum, share(some));", note=note_shares),
        Note("for (int32_t less = 2 * step;", lemmas=padding),
        Loop(
            "left != 0; less =",
            shortening,
            lambda s: s["left"] + ALL - s["less"],
            note=lambda s: {"at first": s["left"]},
            defined=["left"],
        ),
        Loop("first < len; first += 64)", in_blocks, up("first"), defined=["left"]),
        Loop("i < std::min(first + 64, len);", marking, up("i"), defined=["next", "left"]),
        Note("const auto some = hn::BitCast(d16, hn::LoadU(du16, lens + i));", lemmas=one_by_one),
        Loop("next != 0 && left != 0;", using, lambda s: s["next"], defined=["left"]),
        Note("shortened -= more <= left;", note=note_more),
        Cut("auto low = hn::Zero(du16)", lambda s: code(s).made(s)),
        by_lanes(
            1, "MakeCode", lambda s: steps(s, 8) | all_(s, s.part("ranks"), below(s["i"])), defined=["low", "high"]
        ),
        by_lanes(2, "MakeCode", steps, defined=["bits"]),
        dynamic.both("Code", lambda s, done: gaps(s, done) | dynamic.codes[0].made(s) | dynamic.codes[1].made(s)),
        Loop(
            "i < code->used; i += lanes16)",
            lambda s: {"i": And(s["i"] & lanes - 1 == 0, ULE(s["i"], resized(rounded(s, code(s)), 64)))}
            | code(s).gaps(s, s["i"]),
            up("i"),
        ),
        dynamic.precode_lens(),
    ]
    variables = {it: lambda: [Cells(0, 608, 2, False)] for it in names} | {"told": lambda: [Cells(0, 48, 2, False)]}
    parts = [*dynamic.parts, frequencies, before]
    if only:
        enter = lambda s: s.call(frequencies, BitVecVal(288, 64), BitVecVal(14, 64), parts[0]) or {}
        return kernel(only, parts, enter, cuts[:-3], dynamic.codes[0].made, variables=variables)
    return kernel(
        "make", parts, lambda s: s.call(parts[0], frequencies) or {}, cuts, dynamic.invariant, variables=variables
    )


def make_code(kernel, best):
    """For literals, in memory that is not initialized."""
    namespace = {AVX2: "6N_AVX2", SSSE3: "7N_SSSE3", 0: "18N_NEON_WITHOUT_AES"}[best]
    return make(kernel, best, f"_ZN3bun7deflate{namespace}L8MakeCodeEPKtmmRNS0_4CodeE")


def start_block(kernel, best):
    dynamic, codes, items = Dynamic(best), noise("codes", 4100, 4, True), Cells(0, 4 * 338, 4, False)
    bits, lanes = Struct("bits", (16, 8, {"value": (0, 8), "count": (8, 8)}), is_writable=True), dynamic.lanes
    used = [resized(Value(it.used.initial).term, 64) for it in dynamic.codes]
    steps = lambda step, end: lambda s: {"i": And(s["i"] & step - 1 == 0, ULT(s["i"], end + step))}
    told = lambda s, count: all_(s, items, below(count), lambda _, it: ULE(LShR(it, 27), 21))
    short = lambda s: {"lens": And(ULT(s["i"], 32), *(ULE(it, 7) for it in s.lanes("lens", 1)))}

    def telling(s):
        code, at = dynamic.code(s), resized(s["i"])
        end = resized(used[dynamic.codes.index(code)])
        passed = If(at == 0, 0, code.symbol(s, If(ULT(at, end), at, end) - 1) + 1)
        more = s["len"] - s["at first"]
        facts = {"len": And(ULE(more, 2), ULE(139 * resized(more), passed), ULE(passed, code.most))}
        return steps(lanes, resized(end, 64))(s) | facts | told(s, s["len"] + s["i"])

    def in_order(s):
        code, at = dynamic.code(s), resized(s["i"])
        return {it: ULT(code.symbol(s, at + it), 1 << 16) for it in range(lanes)}

    def putting(s):
        written = 8 * (s.offset("out", dynamic.header) - dynamic.header.start) + s["count"]
        is_in = ULT(s.offset("out", dynamic.header) - dynamic.header.start, 896)
        return steps(2, s["len"])(s) | {"out": And(is_in, ULT(s["count"], 8), ULE(written, 86 + 21 * s["i"]))}

    most = lambda done: If(done == 0, 0, If(done == 1, BitVecVal(290, 64), 322))
    cuts = [
        Loop("i < litlen.used; i += 8)", steps(8, used[0]), up("i")),
        Loop("i < offset.used; i += 4)", steps(4, used[1]), up("i")),
        dynamic.precode_lens(),
        Loop("i < dynamic.precode.used; i++)", short, up("i"), forget={"lens": 1, "words": 1}),
        dynamic.both("const Code", lambda s, done: {"len": ULE(s["len"], most(done))} | told(s, s["len"])),
        Note("i < code->used; i += lanes16)", note=lambda s: {"at first": s["len"]}),
        Loop("i < code->used; i += lanes16)", telling, up("i"), lemmas=in_order),
        Cut("memmove(to + lane + 1,", cases=lambda s: [s["lane"] == it for it in range(lanes)], forget={"lane": 8}),
        Loop("i < len; i += 2)", putting, up("i"), defined=["held"]),
    ]
    for it in dynamic.parts[:-1]:
        it.is_writable = False
    enter = lambda s: s.call(dynamic.parts[0], codes, bits) or dynamic.invariant(s.copy(is_frozen=True))
    parts = [*dynamic.parts, codes, bits]
    return kernel("start_block", parts, enter, cuts, lambda s: {}, variables={"items": lambda: [items]})


def functions():
    yield from highway.for_targets(modules, [unmade, make, make_code, start_block])


def replayed(seed):
    rng = Random(seed)
    frequencies = [
        int(rng.random() ** 9 * 9999) * (rng.random() < 0.3 and not 60 < it < 90 * seed) for it in range(320)
    ]
    return pack("<320H", *frequencies) + bytes(4100 + 896)


def replays():
    for arch in ("x64-checks-on", "arm64-checks-on"):
        yield f"replay/{arch}", lambda arch=arch: highway.kernel(modules(arch), "replay", [], None, [], None), replayed
