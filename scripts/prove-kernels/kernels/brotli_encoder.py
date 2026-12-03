"""`src/highway/brotli.rs` with `src/jsc/bindings/highway_brotli.cpp`."""

import re
from functools import cache, partial, reduce
from itertools import accumulate
from operator import or_

from z3 import And, BitVec, BitVecs, Implies, LShR, Not, Or, UDiv, UGE, ULE, ULT

from prover.build import ROOT
from prover.ir.engine import Cut, Loop, Loops, Note, NthLoop
from prover.ir.memory import Cells, Hostile, Region, Struct, word
from prover.ir.staged import resized
from prover.values import formula, select

from . import highway
from .highway import AVX2, all_, bytes_, noise

SOURCE = re.sub(r"//.*", "", (ROOT / "src/highway/brotli.rs").read_text())
SIGNATURES = {it[1]: it.groups()[1:] for it in re.finditer(r"pub (?:safe )?fn (\w+)\((.*?)\)([^;{]*)", SOURCE, re.S)}
SAFE = re.findall(r"pub safe fn (\w+)", SOURCE)
ENTRIES = 7 * 520 + 32
nothing, up, below = lambda s: {}, lambda name: lambda s: ~s[name], lambda count: lambda it: ULT(it, resized(count))


@cache
def modules(arch):
    names = lambda parameters: ", ".join(re.findall(r"(\w+):", parameters))
    return highway.modules(
        arch, "brotli", {it: f"({a}){b} {{ {it}({names(a)}) }}" for it, (a, b) in SIGNATURES.items()}
    )


def safe(arch, name):
    """With what rustc tells about the arguments."""
    arguments = []
    for it in modules(arch)[0].function(f"prove_{name}").parameters:
        if size := it.attributes.get("dereferenceable"):
            is_writable = "readonly" not in it.attributes
            arguments.append(noise(it.value, int(size[0]), it.attributes.get("align", 1), is_writable))
        else:
            arguments.append(resized(BitVec(it.value, it.type.bits), 8 * it.type.size))
    parts = [it for it in arguments if isinstance(it, Hostile)]
    return highway.kernel(modules(arch), name, parts, lambda s: s.call(*arguments) or {}, [], nothing)


def short_codes(kernel, best):
    ring, distances = bytes_("ring"), noise("distances", 16, 4)
    enter = lambda s: s.call(ring, ring.stop, *BitVecs("mask position", 32), BitVec("pair", 16), distances) or {}
    return kernel("short_codes", [ring, distances], enter, [], nothing)


def differences(kernel, best):
    ring = bytes_("ring")
    return kernel("differences", [ring], lambda s: s.call(ring, ring.stop, *BitVecs("a b", 32)) or {}, [], nothing)


def slice_(name, size, align, is_writable=False):
    len_ = BitVec(f"{name}.len", 64)
    return noise(name, size * len_, align, is_writable), len_


def product(a, b):
    return resized(a, 2 * a.size()) * resized(b, 2 * a.size())


def arithmetic(s, law, a, b):
    """ASSUMED: the solvers only get through it for small numbers."""
    s.require("a law of arithmetic", law(*BitVecs("a b", 6)))
    s.assume(law(a, b))
    return {}


def find_switches(kernel, best):
    symbols, (len_, stride, groups) = Cells(0, 2, 2, is_writable=False), BitVecs("len stride groups", 64)
    symbols.stop, symbols.bits = 2 * len_, 64
    costs, bits = slice_("costs", 32, 2), slice_("bits", 4, 2, True)

    def enter(s):
        s.call(symbols, len_, stride, *costs, groups, BitVec("cost", 16), *bits)
        return {"lens": And([ULT(it, 1 << 50) for it in (len_, costs[1], bits[1])])}

    def steps(s, taken=word(0)):
        at = s.offset("symbols", symbols)
        return {
            "bits": s.offset("bits", bits[0]) == 4 * s["groups"] * s["step"],
            "step": And(ULE(s["step"], s["steps"]), ULE(taken, stride), at & 1 == 0, ULE(at, 2 * len_)),
            "symbols": ULE(product(s["steps"] - s["step"], stride), resized(len_ - LShR(at, 1) + taken, 128)),
        }

    divided = lambda a, b: ULE(product(UDiv(a, b), b), resized(a, 2 * a.size()))
    once_less = lambda a, b: Or(a == 0, product(a - 1, b) + resized(b, 2 * a.size()) == product(a, b))
    cuts = [
        Cut("switch (groups) {", cases=lambda s: [groups == it for it in range(1, 5)], keeps_cases=True),
        Note("const auto limit =", note=lambda s: arithmetic(s, divided, len_, stride)),
        Loop(
            "step < steps; ++step",
            steps,
            up("step"),
            note=lambda s: arithmetic(s, once_less, s["steps"] - s["step"], stride),
        ),
        Loop("i < stride; ++i)", lambda s: steps(s, s["i"]), up("i")),
    ]
    parts = [*Region("symbols", symbols, align=2).parts, costs[0], bits[0]]
    return kernel(
        "find_switches", parts, enter, cuts, nothing, may_panic=True, dead=["size_t part = 1;", "sums[part] ="]
    )


def sort_leaves(kernel, best):
    """ASSUMED: the rows are initialized, which they are if a pass moves a leaf to each place."""
    leaves, sorted_, count = slice_("leaves", 8, 8), slice_("sorted", 8, 8, True), BitVec("count", 64)
    rows, lanes = Cells(0, 2 * 3008, 2), 16 if best == AVX2 else 8

    def enter(s):
        s.call(*leaves, count, resized(BitVec("like_shell_sort", 1), 8), *sorted_)
        return {"lens": And(ULT(leaves[1], 1 << 50), ULT(sorted_[1], 1 << 50))}

    at = lambda s, name="at": s.offset(name, rows)
    between = lambda a, b: lambda s: {"at": And(at(s) & 1 == 0, at(s, a) <= at(s), at(s) <= at(s, b))}
    steps = lambda name, step: lambda s: {name: And(s[name] & step - 1 == 0, ULT(s[name], 1024))}
    left = lambda s: s["__end2"] - s["__begin2"]
    are_rows = lambda s: And([Or(at(s, it) == 0, at(s, it) == 3008) for it in ("from", "to")])
    cuts = [
        Loops("; i += kLeafLanes)", steps("i", lanes), up("i"), within="BrotliSortLeaves"),
        Loop("first < count; first += kLeafGroup)", steps("first", 16), up("first")),
        Loop("; at -= gap)", between("lowest", "ours"), at),
        Loop("; at += gap)", between("ours", "highest"), lambda s: ~at(s)),
        Loop("gap : {", lambda s: {"gaps": And(left(s) & 3 == 0, ULE(left(s), 20), are_rows(s))}, left),
    ]
    return kernel(
        "sort_leaves",
        [leaves[0], sorted_[0]],
        enter,
        cuts,
        nothing,
        variables={"rows": lambda: [rows]},
        dead=["highest ="],
    )


def find_matches(kernel, best):
    ring, tables, starts = bytes_("ring"), slice_("tables", 8, 8, True), noise("starts", 32 * 1024, 8, True)
    chunk = Struct("chunk", (44, 4, {"it": (0, 44)}), {"it": 4})
    rungs, count = Struct("rungs", (140, 4, {"it": (0, 140)}), {"it": 4}, True), BitVec("count", 64)
    rungs.region.high = 20 * count
    rungs.check = lambda s, at, size, _: s.require("a rung", And(rungs.region.holds(at, size), at <= 140 - size))
    length, level, start, size_bits = ([BitVec(f"rungs.it[{5 * a + b}]", 32) for a in range(7)] for b in range(4))
    sizes = dict(found=8 * ENTRIES, slots=4 * ENTRIES, entries=4 * ENTRIES, hashes=8 * 656, seeds=4 * ENTRIES)
    sizes |= dict(below=2 * ENTRIES, places=4 * 528, ranks=2 * 544, bytes=928)
    cells, work = dict(slots=4, seeds=2, below=2), {}
    for (name, size), at in zip(sizes.items(), accumulate(sizes.values(), initial=0)):
        work[name] = (
            Cells(at, size, cells[name], name=name) if name in cells else Hostile(at, at + size, True, name=name)
        )
    Region("work", *work.values(), align=8)

    def enter(s):
        s.call(ring, ring.stop, chunk, rungs, count, *tables, work["found"], starts)
        return {"lens": And(ULT(count, 1 << 50), ULT(tables[1], 1 << 50))}

    def checked(s):
        fits = lambda a, b: And(ULT(b - 1, 31), ULE(a + (1 << b), tables[1]), ULE(a + (1 << b), 1 << 32))
        is_rung = lambda it: And(
            ULT(length[it] - 3, 126),
            ULE(length[it - bool(it)], length[it]),
            ULE(level[it], 4),
            fits(resized(start[it], 64), resized(size_bits[it], 64)),
        )
        return {"rungs": And(ULT(count - 1, 7), *(Or(ULE(count, it), is_rung(it)) for it in range(7)))}

    either = lambda s, part, *names: And(
        [Or([s.offset(it, part) == part.start + at for at in (0, (part.stop - part.start) // 2)]) for it in names]
    )
    slots = lambda s, end: all_(
        s,
        work["slots"],
        lambda it: And(UGE(it, 8), ULT(it, resized(end))),
        lambda _, it: ULT(resized(it, 64), tables[1]),
    )

    def lower(s, more=0):
        lists = enumerate(zip(s.lanes("firsts", 8), s.lanes("counts", 8)))
        ranges = [(And(ULT(it, s["n"]), level[it] != 0), a, b + 8) for it, (a, b) in lists] + [(True, s["total"], more)]
        is_in = lambda at: Or([And(a, ULT(resized(at, 64) - b, c)) for a, b, c in ranges])
        return all_(s, work["below"], is_in, lambda _, it: ULT(it, 528))

    hashed = lambda s, n: And(
        either(s, work["hashes"], "hashes", "spare"), ULE(s["hashed"], resized(select(n, length), 64))
    )

    def listing(s):
        n, lists = s["n"], list(zip(s.value("firsts").split(8), s.value("counts").split(8)))
        is_list = lambda it, a, b: And(
            Not(formula((a + b).poison)),
            ULE(a.term, 8 + 520 * it),
            ULE(b.term, 512),
            ULE(a.term + b.term + 8, s["total"]),
            it == 0 or ULE(lists[it - 1][0].term + lists[it - 1][1].term + 8, a.term),
        )
        return (
            {
                "n": And(ULE(n, count), ULE(s["total"] - 8, 520 * n), ULE(s["marked"], 512)),
                "hashed": And(Or(n == count, hashed(s, n)), either(s, work["places"], "places", "next_places")),
                "lists": And([Implies(ULT(it, n), is_list(it, a, b)) for it, (a, b) in enumerate(lists)]),
            }
            | slots(s, s["total"])
            | lower(s)
        )

    seeds = lambda s: all_(s, work["seeds"], below(s["seeds"]), lambda _, it: ULT(it, 2 * ENTRIES))

    def seeding(s):
        most = select(s["n"], [*s.lanes("firsts", 8), s["total"]])
        is_few = And(ULE(s["seeds"], 2 * s["total"]), Or(s["n"] == count, ULE(s["seeds"], 2 * most)))
        return {"n": And(ULE(s["n"], count), is_few)} | seeds(s)

    def picking(s):
        at, end = (select(s["n"], s.lanes(it, 8)) for it in ("firsts", "counts"))
        index = And([it == resized(2 * (at + s["i"]), 16) for it in s.lanes("index", 2)])
        return {"index": index, "i": And(ULT(s["i"], end + 4), ULE(s["seeds"], 2 * (at + s["i"])))} | seeds(s)

    small = lambda name, step=1: lambda s: {name: And(s[name] & step - 1 == 0, ULT(s[name], 1024))}

    def filled(step, **lists):
        """Which entries are initialized, and what holds for them."""

        def invariant(s):
            done, whole = below(s["i"]), below(s["count"])
            facts = {"i": And(s["i"] & step - 1 == 0, ULE(s["i"], s["count"]))}
            return reduce(or_, (all_(s, s.slot(name), *it(s, done, whole)) for name, it in lists.items()), facts)

        return invariant

    so_far = lambda s, done, whole: [done]
    measured = dict(
        forths=lambda s, done, whole: [whole, lambda at, it: ULE(it, 384)], backs=lambda s, _, whole: [whole]
    )
    targets = lambda s, done, whole: [whole, lambda at, it: Implies(done(at), ULT(it, 4096))]
    batch = [
        filled(1, places=so_far, distances=so_far),
        filled(
            8,
            places=lambda s, done, whole: [whole, lambda at, it: Implies(done(at), ULT(it, 512))],
            theres=lambda s, done, _: [done, lambda _, it: ULE(it, s["last"])],
        ),
        filled(1, backs=so_far, forths=lambda s, done, _: [done, lambda _, it: ULE(it, 32)]),
        filled(8, keys=so_far, theres=targets, **measured),
        filled(8),
    ]
    lanes = lambda s: filled(8, **measured)(s) | {"bits": ULT(s["bits"], 256)}
    back = lambda s: s.load(s.value("back"), 4, 1).term
    cuts = [
        Cut("const size_t count = r.to - r.from", checked),
        Loops("for (size_t i = 0; i < count", small("i", 16), up("i"), within="Mark"),
        Loop("n < rung_count; n++)", listing, up("n"), forget={"firsts": 8, "counts": 8}),
        Loop("i < count; i += 8)", small("i", 8), up("i"), within="HashWords"),
        Loop("hashed *= 2,", lambda s: {"hashed": And(hashed(s, s["n"]), UGE(s["hashed"], 3))}, up("hashed")),
        Loop("i + 2 * hashed < reach; i += 8)", small("i"), up("i")),
        Loop(
            "i < high; i += 8)",
            lambda s: {"i": And(ULE(s["low"], s["i"]), ULT(s["i"], 1024))} | slots(s, s["total"] + s["i"] - s["low"]),
            up("i"),
        ),
        Loop("while (marked &&", lambda s: {"marked": ULE(s["marked"], 512)}, lambda s: s["marked"]),
        Loop(
            "i < marked; i += 16)",
            lambda s: {"i": And(s["i"] & 15 == 0, ULE(s["i"], 512), ULE(s["listed"], s["i"]))} | lower(s, s["listed"]),
            up("i"),
        ),
        Loop("i < listed; i++)", lambda s: small("i")(s) | slots(s, s["total"] + s["i"]), up("i")),
        Loop("i < to; i++)", lambda s: {"i": UGE(s["i"], 8)}, up("i")),
        NthLoop("n < rung_count; n++)", seeding, up("n")),
        Loops("i < counts[n]; i += 4)", picking, up("i")),
        Loop("first += kBatch)", lambda s: {"first": ULT(s["first"], 1 << 14)}, up("first")),
        *(NthLoop("i < count; i", a, up("i"), within="BrotliMeasure", number=b) for b, a in enumerate(batch)),
        Loop("bits; bits &= bits - 1)", lanes, lambda s: s["bits"]),
        Loop("for (forth = back = 0;", lanes, lambda s: ~back(s)),
        Loop(
            "length += kSpan)", lambda s: lanes(s) | {"length": ULE(s["length"], 384)}, up("length"), defined=["length"]
        ),
    ]
    variables = {it: partial(Cells, 0, 512, 4, False) for it in "places distances theres forths backs".split()}
    variables = {
        f"BrotliMeasure.{a}": lambda it=b: [it()]
        for a, b in (variables | {"keys": partial(Cells, 0, 1024, 8, False)}).items()
    }
    parts = [ring, chunk, rungs, tables[0], *work.values(), starts]
    return kernel("find_matches", parts, enter, cuts, nothing, variables=variables, may_panic=True)


def functions():
    yield from (
        (f"{name}/{arch}", partial(safe, f"{arch}-checks-on", name)) for arch in ("x64", "arm64") for name in SAFE
    )
    yield from highway.for_targets(modules, [short_codes, differences], highway.TARGETS[1:])
    yield from highway.for_targets(modules, [find_switches, sort_leaves, find_matches])
