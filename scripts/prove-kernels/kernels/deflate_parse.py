"""The stages of `Parse()` in `src/jsc/bindings/highway_deflate.cpp`. Positions count like those in `Scratch`."""

import re
from copy import copy
from functools import partial, reduce
from itertools import accumulate, product, takewhile
from operator import add, or_, sub
from random import Random
from struct import pack
from types import SimpleNamespace

from z3 import (
    And,
    BitVec,
    BitVecs,
    BitVecVal,
    Bool,
    BoolVal,
    Concat,
    If,
    Implies,
    LShR,
    Not,
    Or,
    SignExt,
    UGE,
    UGT,
    ULE,
    ULT,
)
from z3 import Z3_OP_BADD, Z3_OP_BSUB, is_bv_value, is_const, is_expr, simplify, substitute

from prover.ir.engine import Cut, Loop, Note, NthLoop
from prover.ir.memory import (
    Bytes,
    Cells,
    ForAll,
    Hostile,
    Mixed,
    Partial,
    Pointer,
    Pointers,
    Region,
    Unknown,
    Written,
)
from prover.ir.memory import Struct, clauses
from prover.ir.semantics import bits_of, undefined, whole_part, zeros_in_front
from prover.ir.staged import Stage, World, given, resized
from prover.values import Value, formula, select

from . import highway
from .deflate import modules
from .deflate_codes import Code

FAR, NONE, STRIDE, INDEX, BITS = 1 << 15, 40 << 16 | 40 + (1 << 15), 2088, 8191, 19
# Where they start, and the members: offset, size, size of a cell.
UNIONS = {
    0: {"candidates": (0, 33536, 4), "starts": (0, 16640, 2), "ends": (16640, 16896, 2)},
    33536: {"steps": (0, 83520, 8), "folded": (0, 83520, None)},
    117056: {"distances": (0, 33024, 4)},
    150080: {"next": (0, 16512, 2)},
}
FOUND = {"positions": 4352, "earlier": 4352, "firsts found": 4352, "ends found": 4416, "places": 4416, "gaps": 4352}
UNIONS[33536] |= {a: (b - FOUND[a], FOUND[a], 2) for a, b in zip(FOUND, accumulate(FOUND.values()))}
UNIONS[33536]["words"] = 26240, 34816, 4
# With 32 cells in front.
PADDED = "starts", "ends found", "places"
# Sizes, and those of cells.
LADDER = {"near": (8704 * 32, 2), "symbols": (8704 * 16, None), "longest": (8704 * 8, 8), "ending": (8704 * 4, 4)}
LADDER |= {"costs": (8704 * 4, 4), "lens": (8704 * 2, 2), "longer": (33536, 4)}
LADDER |= {f"news{it}": (8208 * 4, 4) for it in range(7)} | {f"first{it}": (69 * 2, 2) for it in range(7)}
LADDER["padding"] = 58, None
NEWS = {f"new {it}": (912 * 4, 4) for it in "found equal starts distances symbols".split()} | {"new longer": (1856, 2)}
least, most = lambda a, b: If(ULT(a, b), a, b), lambda a, b: If(UGT(a, b), a, b)
wide, number, up = lambda it: resized(it, 64), lambda it: BitVecVal(it, 32), lambda name: lambda s: ~s[name]
position, distance = lambda it: LShR(it, 16), lambda it: LShR(it, 16) + FAR - (it & 0xFFFF)
unscaled = lambda it: LShR(whole_part(it), 1) + (~whole_part(it) & 1)
is_scaled = lambda it: ULT(LShR(it, 23) - 128, 15)


class Memory(World):
    ghosts = ("ready",)

    def __init__(self, module, members):
        """`members` of the unions are in the scratch memory. The others are only talked about."""
        super().__init__()
        names = "history len from_ to end window stamp linked"
        vars(self).update(zip(names.split(), BitVecs(names, 32)))
        self.reach, self.hashed, self.offsets, self.has_links = (
            least(self.history, FAR),
            64 + self.len,
            {},
            Bool("links"),
        )
        self.link_mask = resized(BitVec("link_mask", 15))
        for start, union in UNIONS.items():
            for name, (at, size, cell) in union.items():
                at = (start + at) * (name in members)
                self.parts[name] = Cells(at, size, cell, None, name=name) if cell else Partial(at, at + size, at, name)
        real = [self.parts[it] for it in members]
        self.scratch = Region("scratch", *real, align=64)
        for name, it in self.parts.items():
            it.region = self.scratch if name in members else Region(name, it)
        size, _, fields = module.layout("deflate::Batch")
        tables = fields.pop("tables")[0]
        for it in range(7):
            fields |= {
                f"{a}{it}": (tables + 16 * it + b, c) for a, b, c in [("table", 0, 8), ("mask", 8, 4), ("gram", 12, 4)]
            }
        self.batch = {name: BitVec(f"batch.{name}", 8 * size) for name, (_, size) in fields.items()}
        others = {
            "input": Hostile(-wide(self.history) - 64, wide(self.end) + 224),
            "tokens": Partial(0, 4 * wide(LShR(self.end - self.from_, 1) + 16), 0),
            "links": Cells(0, 2 * (FAR + 8), 2, None),
            # A ghost: whether the match can be part of the result.
            "alive": Cells(0, 16512, 2),
        } | {f"table{it}": Hostile(0, 4 * wide(self.batch[f"mask{it}"]) + 4, True) for it in range(7)}
        self.parts |= {name: Region(name, it, align=4 - 3 * (name == "input")).parts[0] for name, it in others.items()}
        links = self.parts["links"]
        links.region.high, links.region.align, check = 2 * wide(self.link_mask + 9), 2, links.check
        links.check = lambda s, at, size, is_store: (
            check(s, at, size, is_store) or s.require("it is in the ring", links.region.holds(at, size))
        )
        ends = [Pointers(134, real[0], 33536, 1072 * a, None, name=b) for a, b in enumerate(["firsts", "lasts"])]
        count, rest = Cells(2144, 8, 8, None, name="count"), Bytes(2152, undefined(88), True, "rest")
        self.parts |= dict(
            zip("firsts lasts count rest".split(), Region("segments", *ends, count, rest, align=8).parts)
        )
        for name, arrays in {"ladder": LADDER, "news": NEWS}.items():
            places = zip(arrays.items(), accumulate((it[0] for it in arrays.values()), initial=0))
            parts = {
                a: Cells(at, b, c, None, name=a) if c else Partial(at, at + b, at, a) for (a, (b, c)), at in places
            }
            self.parts |= dict(zip(parts, Region(name, *parts.values(), align=64).parts))
        self.parts |= {
            it: Region(it, Cells(0, 672, 2, None), align=32).parts[0] for it in ("prices", "guessed", "before")
        }
        # Those on the stack are zeroed at once.
        self.parts |= {
            it: highway.noise(it, 640, 16 if module.target == "x64" else 2, True) for it in ("none", "latest")
        }
        self.parts |= {"known": highway.noise("known", 640, 2), "price": highway.noise("price", 2, 2, True)}
        for it in self.parts.values():
            it.bits = BITS
        start, anchor = self.history + 64, lambda it: self.parts[it].region.anchor
        self.batch |= {"bytes": anchor("input") - wide(start), "oldest": number(128), "window": self.window}
        self.batch |= {"hashFrom": start + 64, "hashTo": start + self.hashed, "end": start + self.end}
        self.batch |= {"from": start + self.from_, "to": start + self.to, "stamp": self.stamp - start}
        self.batch |= {"links": If(self.has_links, anchor("links"), 0), "linkMask": self.link_mask}
        self.batch |= {"linkedFrom": start + 64 - self.linked}
        self.batch |= {f"table{it}": If(self.has_table(it), anchor(f"table{it}"), 0) for it in range(7)}
        is_thorough, self.has_known = self.batch["finder"] == 5, Bool("known")
        self.batch |= {a: If(is_thorough, anchor(b), 0) for a, b in [("ladder", "near"), ("pricePerByte", "price")]}
        self.batch["known"] = If(self.has_known, anchor("known"), 0)
        self.structs = {"batch": (size, 8, fields), "parsed": (20, 4, module.layout("deflate::Parsed")[2])}
        self.structs["reach"] = 24, 8, {"bytes": (0, 8), "from": (8, 8), "history": (16, 8)}
        targets = {"reach.bytes": "input", "bytes": "input", "tokens": "tokens", "segments": "firsts", "ladder": "near"}
        targets |= {"longer": "longer", "news": "news0", "first": "first0", "prices": "prices", "frequencies": "latest"}
        self.targets = {a: self.parts[b] for a, b in targets.items()} | {"scratch": real[0], "found": real[0]}
        self.fixed = {f"batch.{a}": b for a, b in self.batch.items()} | {"reach.from": self.from_}
        self.fixed |= dict.fromkeys([*targets.keys() - {"bytes", "tokens"}, "scratch"], number(0)) | {
            "reach.history": self.history
        }

    def zero(self, part):
        return part.start if part.region.name == "ladder" else 0

    def with_parts(self, parts):
        """In place of those that arguments point at."""
        other, names = copy(self), {part: name for name, part in self.parts.items()}
        other.parts = self.parts | {names[self.targets[a]]: b for a, b in parts.items()}
        other.targets = self.targets | parts
        return other

    def has_table(self, it):
        return ULT(it, self.batch["tableCount"])

    def facts(self, a):
        batch, order = self.batch, lambda *it: And([ULE(a, b) for a, b in zip(it, it[1:])])
        mask, flags = self.link_mask, [ULT(batch[f"gram{it}"] - 3, 22) for it in range(7)]
        facts = {
            "ranges": And(order(64, self.from_, self.to, self.end, 64 + 8480), order(self.len, 8192)),
            "end": And(ULE(self.hashed, self.end), ULT(wide(self.history) + wide(self.end) + 64, 1 << 32)),
            "window": ULT(self.window - 1, FAR),
            "tables": And(ULE(batch["tableCount"], 7), *(Implies(self.has_table(a), b) for a, b in enumerate(flags))),
            "links": Implies(
                self.has_links, And(mask & mask + 1 == 0, ULE(self.len + 8, mask), ULE(self.linked, mask - 8))
            ),
            "costs": And([UGE(it, 33) for it in Value.of(batch["distanceCosts"]).lanes(1)]),
        }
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
        return self.parts.get(name) or s.slot(name)

    def cell(self, s, name, it):
        part = self.part(s, name)
        return part.read(s, self.scaled(it, part.cell_size) + 64 * (name in PADDED))

    def get(self, s, name, it):
        term = self.cell(s, name, it).term
        return resized(term, max(32, term.size()))

    def has(self, s, name, it, holds=lambda _: True):
        return And(Not(formula(self.cell(s, name, it).poison)), holds(self.get(s, name, it)))

    def relate(self, s, name, some, others):
        """It takes long to find out that this is needed."""
        for a, b in product(some, others):
            s.assume(Implies(a == b, self.get(s, name, a) == self.get(s, name, b)))

    def number_at(self, offset, size):
        it = resized(LShR(offset, size.bit_length() - 1))
        self.offsets[it.get_id()] = resized(offset, BITS), size, it
        return it

    def each(self, s, name, holds):
        part = self.part(s, name)
        return {name: ForAll(part, lambda at: holds(self.number_at(at, part.cell_size) - 32 * (name in PADDED)))}

    def all_(self, s, name, is_in, holds=lambda *_: True):
        """`is_in` may be a count."""
        is_in = is_in if callable(is_in) else lambda it, count=resized(is_in): ULT(it, count)
        return self.each(s, name, lambda it: Implies(is_in(it), self.has(s, name, it, partial(holds, it))))

    def is_candidate(self, it, last):
        """At most 64 too far."""
        is_near = And(ULT(distance(it) - 1, FAR), ULE(distance(it), self.reach + position(it)))
        return And(UGE(position(it), 64), ULE(position(it), last), is_near)

    def is_last(self, at, it):
        return Or(it == NONE, self.is_candidate(it, at))

    def is_own(self, at, it):
        is_found = And(self.is_candidate(it, at), position(it) == at)
        return If(
            And(ULT(at, 64 - self.overwritten), self.batch["finder"] != 5),
            it == NONE,
            Or(it == 0, If(ULT(at, 64), it == NONE, is_found)),
        )

    def is_distance(self, it, start):
        return And(is_scaled(it), ULE(unscaled(it) + 64, least(self.history, FAR + 64) + start))

    def follows(self, s, it, end):
        """The match is alive, and 3 bytes are left of it."""
        is_long = UGE(self.get(s, "ends", it), most(self.get(s, "starts", it), end) + 3)
        return Or(it == 0, And(ULE(it, INDEX), self.get(s, "alive", it) != 0, is_long))

    def chain(self, s, is_alive=None, also=lambda _: True):
        def holds(it):
            end = self.get(s, "ends", it)
            return And(
                self.has(s, "starts", it, lambda start: ULE(start, self.end)),
                self.has(s, "ends", it, lambda end: ULE(end, self.end)),
                self.has(s, "distances", it, is_scaled),
                self.has(s, "next", it, lambda it: self.follows(s, it & INDEX, end)),
            )

        is_alive = is_alive or (lambda it: self.get(s, "alive", it) != 0)
        return self.each(
            s, "alive", lambda it: And(Implies(And(it != 0, is_alive(it)), holds(it)), Or(it == 0, also(it)))
        )

    def mark(self, s, is_alive, stays=lambda _: BoolVal(False)):
        part, holds = self.parts["alive"], lambda at: Value.of(If(is_alive(self.number_at(at, 2)), BitVecVal(1, 16), 0))
        new = Written(Unknown("", True), BitVecVal(0, BITS), 16512, holds, False)
        s.memory[part] = Mixed(lambda at: stays(self.number_at(at, 2)), s.content(part), new)
        return {}

    def written(self, end):
        return {"tokens": ForAll(self.parts["tokens"], lambda at: at < end)}


class Step(Stage):
    members, writes = ("starts", "ends", "steps", "distances", "next"), ()
    # Arguments that may point at other arrays of the same size, and how those are aligned.
    alike = {}

    def __init__(self, world, function):
        super().__init__(world, function)
        self.w, self.flags = world, [it == "1" for it in re.findall(r"Lb(\d)E", function.name)]
        self.lanes = 8 if "AVX2" in function.name else 4
        world.overwritten = self.lanes * ("NEON" not in function.name)
        overlap = lambda a, b: a[0] < b[0] + b[1] and b[0] < a[0] + a[1]
        others = [b for it in UNIONS.values() for a in it.keys() & {*self.writes} for b in it if overlap(it[a], it[b])]
        self.changes = dict.fromkeys([*self.writes, *others])

    def call(self, s, it, values):
        parts = {a: s.pointer(b.term).part for a, b in self.named(values).items() if a in self.alike}
        for name, part in parts.items():
            usual = self.targets[name]
            assert (
                part.stop - part.start == usual.stop - usual.start
                and (part.start - usual.start) % self.alike[name] == 0
            )
        s.require("the arrays are apart", len({*parts.values()}) == len(parts))
        return Stage.call(type(self)(self.w.with_parts(parts), self.function), s, it, values)

    def number(self, s, name, value):
        if name.startswith(("batch.", "table.", "grams", "known", "latest")):
            return value.term, Not(formula(value.poison))
        return super().number(s, name, value)

    def touch(self, *names):
        """A lemma that brings up what is known about these matches."""
        return lambda s: {it: ULT(self.w.get(s, "alive", resized(s[it])), 1 << 16) for it in names}

    def small(self, s, *names):
        return And([ULT(s[it], 1 << 16) for it in names])


HASHING = ("candidates", "folded", "distances", "next")
SAMPLING = ("candidates", *FOUND, "words", "next")


class EndOfMatch(Step):
    def pre(self, s, a):
        is_in = And(ULE(a.bytes, 64), ULT(a.at, 1 << 16), ULE(a.end, self.w.end + 64 - a.bytes))
        return {"end": is_in, "distance": ULE(a.distance, self.w.reach + 64 + a.bytes + a.at)}

    def post(self, s, a, new, result):
        return {"end": And(ULE(a.at, result), ULE(result, most(a.at, a.end + 31)))}

    def cuts(self, a):
        is_in = lambda s: {"at": And(ULE(wide(a.at), s["at"]), ULE(s["at"], wide(most(a.at, a.end + 31))))}
        return [Loop("at < end; at += 32)", is_in, up("at"))]


class Scaled(Step):
    def pre(self, s, a):
        return {"distance": ULT(a.distance, 1 << 28)}

    def post(self, s, a, new, result):
        return {"scaled": Implies(ULE(a.distance, FAR), is_scaled(result))}


class FindRuns(Step):
    members, writes = HASHING, ["candidates"]

    def pre(self, s, a):
        return {"found": a.found == 0} | self.w.all_(s, "candidates", number(64), self.w.is_last)

    def post(self, s, a, new, result):
        return self.w.all_(s, "candidates", self.w.hashed, self.w.is_last)

    def are_here(self, s, first, back=0):
        return And([it == (first + at) * 0x10001 + FAR - back for at, it in enumerate(s.lanes("here", 4))])

    def cuts(self, a):
        def finding(s):
            at = 64 + resized(s["at"])
            facts = {"here": self.are_here(s, at, 1), "at": And(s["at"] & self.lanes - 1 == 0, ULE(s["at"], 8192))}
            facts["carried"] = And([self.w.is_last(at - 1, it) for it in s.lanes("carried", 4)])
            return facts | self.w.all_(s, "candidates", at, self.w.is_last)

        return [Loop("; at += lanes32)", finding, up("at"))]


class WithTable(FindRuns):
    """It is proved for the first, and they are all alike."""

    writes = ["candidates", *(f"table{it}" for it in range(7))]

    def any_value(self, s, name, size, variable):
        batch = self.w.batch
        own = {"table.coerce0": batch["table0"], "table.coerce1": Concat(batch["gram0"], batch["mask0"])}
        own["grams"] = self.w.scratch.anchor + 33536
        return Value.of(own[name]) if name in own else super().any_value(s, name, size, variable)

    def is_table(self, a):
        batch, (entries, rest) = self.w.batch, (vars(a)[f"table.coerce{it}"] for it in "01")
        is_it = lambda it: And(entries == batch[f"table{it}"], rest == Concat(batch[f"gram{it}"], batch[f"mask{it}"]))
        return {"table": Or([And(self.w.has_table(it), is_it(it)) for it in range(7)])}


class Hash(WithTable):
    alike = {"found": 64}
    options = {"variables": {"ring": lambda: [with_bits(Cells(0, 512, 4, False))]}}

    def pre(self, s, a):
        w, folded = self.w, self.w.parts["folded"]
        is_folded = self.given(s, a)["not the input"]
        grams = ForAll(folded, lambda at: And(is_folded, at < folded.start + wide(w.len) + 48))
        facts = {"found": a.found == 0, "grams": Implies(is_folded, a.grams == w.scratch.anchor + folded.start)}
        facts["thorough"] = Or(self.flags == [True, True, False], w.batch["finder"] != 5)
        count = number(64) if self.flags[1] else w.hashed
        return facts | {"folded": grams} | self.is_table(a) | w.all_(s, "candidates", count, w.is_own)

    def given(self, s, a):
        """Of which even more can be read."""
        return {"not the input": a.grams != self.w.parts["input"].region.anchor + 64}

    def found(self, s, done):
        w, (_, is_first, is_last) = self.w, self.flags
        holds = lambda at, it: If(ULT(at, done), w.is_last(at, it), w.is_own(at, it)) if is_last else w.is_own(at, it)
        return w.all_(s, "candidates", least(done, w.hashed) if is_first else w.hashed, holds)

    def post(self, s, a, new, result):
        return self.found(s, self.w.hashed)

    def cuts(self, a):
        w, lanes, is_neon = self.w, self.lanes, "NEON" in self.function.name

        def ring(s, first, count, is_old=False):
            is_slot = lambda at, it: Or(is_old, UGE(at, 64), ULE(it, w.batch["mask0"]))
            return w.all_(s, "ring", lambda it: ULT(it - resized(first) & 63, count), is_slot)

        def starting(s):
            done = s["i"] - s["at"]
            if is_neon:
                return {"i": And(done & 15 == 0, ULE(done, 32))} | ring(s, s["at"], resized(done))
            return {"i": And(done & lanes - 1 == 0, ULE(done, 32 + lanes))} | ring(s, s["at"] - lanes, resized(done))

        def carried(s, last):
            return And([w.is_last(last, it) for it in s.lanes("carried", 4)])

        def apart(at):
            return [64 + at + it // 4 + it % 4 * 4 for it in range(16)]

        def hashing(s, ahead=number(0)):
            at = resized(s["at"]) + ahead
            if is_neon:
                facts = {"here": And([b == a * 0x10001 + FAR for a, b in zip(apart(at), s.lanes("heres", 4))])}
                facts |= {"at": And(s["at"] & 15 == 0, ULE(s["at"], wide(w.len))), "carried": carried(s, 63 + at)}
                return facts | ring(s, at, 32) | self.found(s, 64 + at)
            first, pairs = 64 + at - lanes, zip(s.lanes("back", 4), s.lanes("farthest", 4))
            is_near = lambda it: And(at != 0, ULT(-it - 1, FAR), ULE(-it, w.reach + first))
            return (
                {
                    "here": self.are_here(s, first),
                    "at": And(s["at"] & 15 == 0, ULE(s["at"], wide(w.len))),
                    "back": And(carried(s, first - 1), *(Or(ULT(a, b), is_near(a)) for a, b in pairs)),
                }
                | ring(s, at, 32)
                | self.found(s, first)
            )

        def in_stretch(s, ahead=number(0)):
            return {
                "stop": And(ULT(s["at"], s["stop"]), ULE(s["stop"], s["began"] + 64), ULE(s["began"], s["at"]))
            } | hashing(s, ahead)

        def skipping(s):
            at = 64 + resized(s["at"])
            facts = {"here": self.are_here(s, at), "at": And(s["at"] & lanes - 1 == 0, ULE(s["at"], s["resume"]))}
            stop = 64 + resized(s["stop"])
            own = w.all_(s, "candidates", lambda it: ULT(it - stop, at - stop), w.is_own)
            return facts | {"on": UGE(s["at"], s["stop"]), "candidates": both(self.found(s, at), own)}

        def keeping(s):
            pairs = zip(s.lanes("here", 4), s.lanes("back", 4)) if 3 <= s["step"].as_long() < 7 else ()
            return dict(enumerate(Or(b == 0, w.is_last(position(a) - lanes, b)) for a, b in pairs))

        def chosen(s, first=0, count=16):
            pairs = list(zip(apart(resized(s["Hash.at"])), s.lanes("kept", 4)))[first : first + count]
            return dict(enumerate((w.is_last if self.flags[2] else w.is_own)(*it) for it in pairs))

        def merged(s):
            return chosen(s) | {"latest": And(not self.flags[2] or s.value("latest").term == s.value("kept")[48:].term)}

        def finishing(s):
            facts = {"at": And(ULE(s["began"], s["at"]), ULE(s["at"], wide(w.len)))}
            return facts | self.found(s, 64 + resized(s["at"]))

        is_near = lambda s: {
            "distance": And(ULT(s["distance"] - 1, FAR), ULE(s["distance"], wide(w.reach) + s["at"] + 56))
        }
        rest = [
            Cut("const size_t end = std::min(len,", is_near, forget={"distance": 8}, defined=["distance"]),
            Loop("i < resume && distance", lambda s: {"i": self.small(s, "i")}, up("i")),
            Loop("at < resume; at += lanes32)", skipping, up("at"), forget={"here": 4}),
            Loop("for (; at < len; at++)", finishing, up("at")),
        ]
        if is_neon:
            vectors = dict(forget={"carried": 4, "heres": 4}, defined=["stamps", "carried", "heres"])
            exchanged = lambda s: {"ring": both(ring(s, s["at"] + 16, 32), ring(s, s["at"], 16, True))}
            return [
                Loop("i < at + ahead; i += group)", starting, up("i"), defined=["stamps"]),
                Loop("while (at + group <= len)", hashing, up("at"), note=lambda s: {"began": s["at"]}, **vectors),
                Loop("uint32_t *slots = ring +", in_stretch, up("at"), **vectors),
                Cut("Fence(slots);", exchanged, defined=["stamps"]),
                Note("heres[i] = hn::Add(heres[i],", lemmas=lambda s: chosen(s, 4 * s["i"].as_long(), 4)),
                *[Cut("latest = hn::Max(latest,", merged, forget={"kept": 4}, defined=["kept"])] * self.flags[2],
                Cut(
                    "hn::StoreInterleaved2(",
                    lambda s: chosen(s) | {"carried": carried(s, 79 + resized(s["Hash.at"]))},
                    forget={"kept": 4, "carried": 4},
                    defined=["kept", "carried"],
                ),
                *rest,
            ]
        hashes, kept = ["gram", "rest", "hashes", "stamps"], ["back", "farthest", "carried", "here"]
        vectors = dict(forget=dict.fromkeys(hashes + kept, 4), defined=hashes + kept)
        in_group = lambda s: {"i": And(s["i"] & lanes - 1 == 0, ULE(s["i"], 16))} | in_stretch(s, resized(s["i"]))
        return [
            Loop("i <= at + ahead; i += lanes32)", starting, up("i"), defined=hashes),
            Loop("while (at + group <= len)", hashing, up("at"), note=lambda s: {"began": s["at"]}, **vectors),
            Loop("uint32_t *slots = ring +", in_stretch, up("at"), **vectors),
            Loop("i < group; i += lanes32)", in_group, up("i"), **vectors),
            Note("if (step >= 3 && step < 7)", lemmas=keeping),
            *rest,
        ]


def both(facts, more):
    """About one part."""
    [(name, it)] = more.items()
    return ForAll(it.part, lambda at, first=facts[name]: And(first.holds(at), it.holds(at)))


def counts(s, name, size, first):
    return And([it == resized(first + at, 8 * size) for at, it in enumerate(s.lanes(name, size))])


def with_bits(part):
    part.bits = BITS
    return part


class HashSome(WithTable):
    members, writes = SAMPLING, ["words", "table0"]

    def words(self, s, end, first=None):
        """From `first` on, they are slots."""
        is_slot = lambda at, it: first is None or Or(UGE(at - first, end - first), ULE(it, self.w.batch["mask0"]))
        return self.w.all_(s, "words", lambda it: Or(ULT(it, end), ULT(it - 4352, end)), is_slot)

    def pre(self, s, a):
        return self.is_table(a) | {"first": vars(a)["table.coerce0"] == self.w.batch["table0"]}

    def post(self, s, a, new, result):
        count = LShR(self.w.len, 1 + ("ILm4E" in self.function.name))
        return self.words(s, count + 4 * self.lanes - 1 & -4 * self.lanes)

    def cuts(self, a):
        w, shift = self.w, 1 + ("ILm4E" in self.function.name)
        group, count = 16 if "NEON" in self.function.name else self.lanes, LShR(w.len, shift)
        offset = lambda s, name: s.offset(name, w.parts["words"]) - w.parts["words"].start
        is_at = lambda s, at: s.offset("bytes", w.parts["input"]) == 64 + (wide(at) << shift)

        def starting(s):
            at = resized(s["at"])
            return {"at": And(s["at"] & group - 1 == 0, ULE(s["at"], 32), is_at(s, at))} | self.words(s, at, number(0))

        def exchanging(s, is_rest=False):
            slots = offset(s, "slots")
            facts = {"slots": And(slots & 3 == 0, ULE(slots, wide(4 * count)))}
            facts["entries"] = offset(s, "entries") == slots + 17408
            at = w.number_at(slots, 4)
            if is_rest:
                return facts | self.words(s, (count & -group) + 32, at)
            return facts | {"bytes": And(at & group - 1 == 0, is_at(s, at + 32))} | self.words(s, at + 32, at)

        left = lambda s: ~offset(s, "slots")
        return [
            Loop("at < ahead; at += group)", starting, up("at"), defined=["stamps"]),
            Loop("slots + group <= end;", exchanging, left, defined=["stamps"]),
            Loop("slots != end; slots++)", partial(exchanging, is_rest=True), left),
        ]


class Thin(HashSome):
    writes = ["positions", "earlier"]

    def is_found(self, at, earlier):
        return And(ULT(at - 64, self.w.len + 128), ULE(at + FAR - earlier, least(self.w.reach + at - 64, number(FAR))))

    def found(self, s, count):
        w = self.w
        return w.all_(s, "earlier", count, lambda at, it: w.has(s, "positions", at, lambda at: self.is_found(at, it)))

    def pre(self, s, a):
        count = LShR(self.w.len, LShR(a.few, 1)) + 4 * self.lanes - 1 & -4 * self.lanes
        return {"few": Or(a.few == 2, a.few == 4)} | self.words(s, count)

    def post(self, s, a, new, result):
        return {"count": ULE(result, 2048)} | self.found(s, result)

    def cuts(self, a):
        w, old = self.w, lambda s: s.offset("old", self.w.parts["words"]) - self.w.parts["words"].start

        def thinning(s):
            done = w.number_at(old(s), 4)
            pairs = [resized(64 + (done + 2 * it << LShR(a.few, 1)), 16) for it in range(2 * self.lanes)]
            facts = {"old": And(old(s) & 16 * self.lanes - 1 == 0, ULE(old(s), 4 * 4096))}
            facts["count"] = ULE(s["count"], LShR(old(s), 3))
            facts["pairs"] = And([a == b for a, b in zip(s.lanes("pairs", 2), pairs)])
            return facts | self.found(s, s["count"])

        def chosen(s):
            pairs = zip(s.lanes("positions", 2), s.lanes("distances", 2))
            return dict(enumerate(self.is_found(resized(a), resized(a - b ^ FAR)) for a, b in pairs))

        vectors = ["positions", "distances", "one", "other"]
        return [
            Loop("old < end; old += 2 * lanes16)", thinning, lambda s: ~old(s), defined=["before", "pairs"]),
            Cut("const auto goesOn =", chosen, forget=dict.fromkeys(vectors, 2), defined=vectors),
        ]


class Measure(Thin):
    writes = ["positions", "earlier", "firsts found", "ends found", "words", "next"]

    def matches(self, s, count, also=lambda *_: True):
        is_end = lambda at, it: And(ULE(it, self.w.end), also(at, it))
        return self.w.all_(s, "firsts found", count) | self.w.all_(s, "ends found", count, is_end)

    def pre(self, s, a):
        return {"count": And(ULE(a.count, 2048), a.end == self.w.end)} | self.found(s, a.count)

    def post(self, s, a, new, result):
        w = self.w
        return w.all_(s, "positions", a.count + 16) | w.all_(s, "earlier", a.count + 16) | self.matches(s, a.count)

    def cuts(self, a):
        w, lanes = self.w, 2 * self.lanes
        measured = lambda s, count: self.matches(s, count, lambda a, b: UGE(b, least(w.get(s, "positions", a), w.end)))
        listed = lambda s, is_in: w.all_(s, "next", is_in, lambda _, it: ULT(it, a.count))

        def padded(s):
            brings_up = lambda at, _: ULT(w.get(s, "earlier", at), 1 << 16)
            return self.found(s, a.count + 16) | w.all_(s, "positions", a.count + 16, brings_up)

        def comparing(s):
            is_in = lambda it: Or(ULT(wide(it), s["i"]), ULT(it - a.count, lanes))
            return {"i": ULE(s["i"], wide(a.count))} | w.all_(s, "words", lambda it: Or(is_in(it), is_in(it - 4352)))

        def measuring(s):
            facts = {"i": And(s["i"] & lanes - 1 == 0, ULE(s["i"], 2048), ULE(s["unfinished"], s["i"]))}
            facts["indices"] = counts(s, "indices", 2, resized(s["i"]))
            return facts | measured(s, s["i"]) | listed(s, s["unfinished"])

        def rounds(s):
            facts = {"equal": And(ULE(s["equalSoFar"], 96), ULE(s["unfinished"], 2048))}
            return facts | measured(s, a.count) | listed(s, s["unfinished"])

        def extending(s):
            is_in = lambda it: Or(ULT(wide(it), s["kept"]), And(UGE(wide(it), s["i"]), ULT(wide(it), s["unfinished"])))
            facts = {"kept": And(ULE(s["kept"], s["i"]), ULE(s["i"], s["unfinished"]))}
            return facts | measured(s, a.count) | listed(s, is_in)

        is_short = lambda s: dict(enumerate(ULE(it, 255) for it in s.lanes("ahead", 2)))
        is_neon = "NEON" in self.function.name
        return [Loop("i < count; i++)", comparing, up("i"))] * (not is_neon) + [
            Cut("const auto oldest =" if is_neon else "std::fill_n(found.words[0]", padded),
            Loop("i < count; i += lanes16)", measuring, up("i"), defined=["indices"]),
            Cut("const auto positions =", is_short, forget={"back": 2, "ahead": 2}, defined=["back", "ahead"]),
            Loop("equalSoFar += 32)", rounds, up("equalSoFar")),
            Loop("i = 0; i < unfinished; i++)", extending, up("i")),
            Loop("covered = 0; i <", lambda s: measured(s, a.count), up("i"), defined=["covered"]),
        ]


class TakeUseful(Measure):
    writes = ["positions", "firsts found", "ends found", "places", "gaps"]

    def pre(self, s, a):
        return {"count": ULE(a.count, 2048)} | Measure.post(self, s, a, a, 0)

    def post(self, s, a, new, result):
        return {"count": ULE(result, 2048)} | self.w.all_(s, "positions", result) | self.matches(s, result)

    def cuts(self, a):
        w, lanes = self.w, 2 * self.lanes

        def padding(s):
            done = s["i"] - wide(a.count)
            return {"i": And(done & lanes - 1 == 0, ULE(done, 80))} | self.matches(s, s["i"])

        def kept(s, done):
            facts = {"taken": ULE(s["taken"], wide(done))} | w.all_(s, "positions", a.count + 16)
            return facts | self.matches(s, a.count + 80)

        def taking(s):
            first = resized(s["first"])
            facts = {"first": And(s["first"] & 15 == 0, ULT(s["first"], wide(a.count) + 48))}
            facts |= w.all_(s, "places", least(first + 32, a.count + 64)) | w.all_(s, "gaps", first)
            return facts | kept(s, most(first, number(32)) - 32)

        def packing(s):
            done = s["i"] + 32 - s["first"]
            return {"i": And(done & lanes - 1 == 0, ULE(done, 16))} | kept(s, resized(s["i"]))

        covered = lambda s: w.all_(s, "gaps", s["first"] + 16)
        prepared = lambda s: w.all_(s, "places", least(resized(s["first"]) + 48, a.count + 64))
        return [
            Loop("i < count + 2 * lag + group;", padding, up("i")),
            Loop("first < count + lag;", taking, up("first"), defined=["at"]),
            Cut("Fence(&found);", prepared),
            Cut("if (first < lag)", covered, forget={"at": 4}, defined=["at"]),
            Loop("i < first - lag + group;", packing, up("i")),
        ]


class BeforeLongMatch(Step):
    def __init__(self, world, function):
        super().__init__(world, function)
        self.targets = {a: b for a, b in world.targets.items() if a != "found"}

    def pre(self, s, a):
        return {"found": self.w.is_last(self.w.end, a.found)}

    def post(self, s, a, new, result):
        return {"start": ULT(result, position(a.found))}

    def cuts(self, a):
        is_in = lambda s: {"start": And(s["start"] >= 8, s["start"] <= s["position"])}
        return [Loop("start > lowest; start -= 32)", is_in, lambda s: s["start"])]


class TakeFirst(Step):
    writes = ["starts", "ends", "distances", "next", "alive", "table0"]

    def pre(self, s, a):
        w = self.w
        is_long = Implies(self.flags[0], UGT(w.batch["gram0"], 4))
        return {"table": And(w.has_table(0), is_long), "ends": And(a.hashed == w.hashed, a.end == w.end)}

    def post(self, s, a, new, result):
        return {"first": self.w.follows(s, result, self.w.from_)} | self.w.chain(s)

    def taken(self, s, count, shortest):
        w, at = self.w, resized(s["at"])

        def holds(it, end):
            start, before = w.get(s, "starts", it), If(it == 1, w.from_, w.get(s, "ends", it - 1))
            return And(
                ULE(end, least(w.end, at)),
                w.has(s, "starts", it),
                UGE(end, most(start, before) + shortest),
                w.has(s, "distances", it, is_scaled),
                Or(it == count, w.has(s, "next", it, lambda next_: next_ == it + 1)),
            )

        facts = {
            "at": And(
                self.small(s, "at", "count"),
                ULT(count, INDEX),
                ULE(w.from_ + shortest * count, at),
                ULE(at, w.end + 31),
            )
        }
        return facts | w.all_(s, "ends", lambda it: ULT(it - 1, count), holds)

    def cuts(self, a):
        w, taking = self.w, lambda s: self.taken(s, resized(s["count"]), 4)
        return [
            Loop("at < reach.from; at++)", lambda s: {"at": self.small(s, "at")}, up("at")),
            Loop("at < hashed; at++)", taking, up("at")),
            Loop("; at += 32)", lambda s: {"at": self.small(s, "at")}, up("at")),
            Note(
                "scratch.next[count] = 0;",
                note=lambda s: w.mark(s, lambda it, count=resized(s["count"]): ULE(it, count)),
            ),
        ]


class PutPieces(Step):
    writes, sets = ["starts", "tokens", "alive"], ["parsed.runDistance"]

    def __init__(self, world, function):
        super().__init__(world, function)
        self.targets = world.targets | {"result": world.parts["tokens"]}

    def pre(self, s, a):
        w = self.w
        return (
            {
                "match": And(ULE(w.from_, a.start), ULE(a.start, a.at), ULE(a.start + 258, a.at), ULE(a.at, w.end)),
                "distance": is_scaled(a.distance),
                "next": And(w.follows(s, a.match, a.at), Or(a.cutAt == 0, a.cutAt == w.end), ULE(a.isHasty, 1)),
                "room": And(a.tokens & 3 == 0, ULE(a.tokens, 2 * (a.start - w.from_) + 2)),
            }
            | w.written(wide(a.tokens))
            | w.chain(s)
        )

    def post(self, s, a, new, result):
        w, at = self.w, self.w.get(s, "starts", number(-32))
        facts = {
            "at": And(w.has(s, "starts", number(-32)), UGT(at, a.start), ULE(at, a.at), w.follows(s, a.match, a.at))
        }
        facts["room"] = And(result & 3 == 0, ULE(result, 2 * (at - w.from_)))
        return facts | w.written(wide(result)) | w.chain(s)

    def cuts(self, a):
        w = self.w

        def pieces(s):
            to, done = s.offset("tokens", w.parts["tokens"]), s["at"] - s["len"] - wide(a.start)
            is_in = And(ULE(s["len"], s["at"] - wide(a.start)), Or(s["len"] == 0, UGE(s["len"], 3)))
            room = 2 * (done + wide(a.start - w.from_)) + If(done == 0, BitVecVal(2, 64), 0)
            return {"len": is_in, "to": And(to & 3 == 0, ULE(to, room))} | w.written(to)

        at = lambda s: {
            "at": And(ULE(wide(a.start) + 258, s["at"]), ULE(s["at"], wide(a.at)), s["len"] == s["at"] - wide(a.start))
        }
        return [
            Note("size_t len = at - start;", lemmas=self.touch("match")),
            Cut(
                "for (size_t piece;",
                lambda s: at(s) | {"next": w.follows(s, a.match, a.at)} | w.chain(s),
                forget={"at": 8, "len": 8},
            ),
            Loop("len != 0; len -= piece)", pieces, lambda s: s["len"]),
            Loop("tries < 3 && alike != 0;", variant=up("tries")),
        ]


class PutTokens(Step):
    writes, sets = PutPieces.writes, ["parsed.runDistance", "parsed.tokens", "parsed.position"]

    def pre(self, s, a):
        w = self.w
        facts = {"ends": And(a.tokens == 0, a.to == w.to, Or(a.cutAt == 0, a.cutAt == w.end), ULE(a.isHasty, 1))}
        return (
            facts
            | {"first": w.follows(s, a.match, w.from_)}
            | w.chain(s, lambda it: And(a.match != 0, w.get(s, "alive", it) != 0))
        )

    def post(self, s, a, new, result):
        count = new.parsed.tokens
        return {"count": ULE(count, LShR(self.w.end - self.w.from_, 1) + 2)} | self.w.written(4 * wide(count))

    def cuts(self, a, more=0):
        w, to = self.w, lambda s: s.offset("tokens", self.w.parts["tokens"])

        def putting(s):
            at, match = resized(s["at"]), resized(s["match"])
            facts = {"at": And(self.small(s, "at", "match"), ULE(w.from_, at), ULE(at, w.end), w.follows(s, match, at))}
            facts["to"] = And(to(s) & 3 == 0, ULE(to(s), wide(2 * (at - w.from_))))
            return facts | w.written(to(s)) | w.chain(s, lambda it: And(match != 0, w.get(s, "alive", it) != 0))

        def literals(s):
            at = s.offset("bytes", w.parts["input"])
            facts = {"bytes": And(at == s["stop"] - s["len"], ULE(s["len"], s["stop"] - wide(w.from_)))}
            return facts | {"to": And(to(s) & 3 == 0, ULE(to(s), 2 * (at - wide(w.from_)) + more))} | w.written(to(s))

        return [
            Loop("while (match != 0)", putting, up("at"), lemmas=self.touch("match"), defined=["at", "match"]),
            Note(
                "const auto put = [&](auto pairs)",
                note=lambda s: {"stop": s.offset("bytes", w.parts["input"]) + s["len"]},
            ),
            Loop("len -= lanes16, bytes += lanes16", literals, lambda s: s["len"]),
        ]


class PutTaken(TakeUseful):
    writes, sets = [*TakeUseful.writes, "words", "next", "tokens"], PutTokens.sets
    post = PutTokens.post

    def pre(self, s, a):
        facts = {"ends": And(a.tokens == 0, a.to == self.w.to, a.end == self.w.end, ULE(a.endsInput, 1))}
        return facts | TakeUseful.post(self, s, a, a, a.count)

    def cuts(self, a):
        w, lanes = self.w, 2 * self.lanes
        from_first = lambda count: lambda it: ULT(it + 1, resized(count) + 1)
        is_place = lambda s, it: ULE(it, most(resized(s["room"]), number(2)))
        all_ = lambda s: 2 * wide(w.get(s, "places", a.count - 1))
        some = lambda s: s.offset("some", w.parts["tokens"])

        def ends(s, count):
            return w.all_(s, "ends found", from_first(count), lambda _, it: ULE(it, w.end))

        def padded(s):
            count = a.count + lanes
            return w.all_(s, "positions", count) | w.all_(s, "firsts found", count) | ends(s, count)

        def placing(s):
            facts = {"i": And(s["i"] & lanes - 1 == 0, ULT(s["i"], wide(a.count) + lanes))}
            facts["unfinished"] = ULE(s["unfinished"], s["i"])
            facts["indices"] = counts(s, "indices", 2, resized(s["i"]))
            follows = lambda at, it: And(is_place(s, it), If(at == -1, it == 0, UGE(it, 2)))
            facts |= w.all_(s, "words", s["i"]) | w.all_(s, "places", from_first(s["i"]), follows)
            facts |= w.all_(s, "gaps", s["i"], lambda _, it: ULE(wide(it), s["room"]))
            return facts | w.all_(s, "next", s["unfinished"], lambda _, it: ULT(wide(it), s["i"]))

        def putting(s):
            is_at = s["place"] == wide(w.get(s, "places", resized(s["i"]) - 1))
            facts = {"i": ULE(s["i"], wide(a.count)), "place": is_at, "in": is_place(s, resized(s["place"]))}
            return facts | w.written(all_(s))

        is_in = lambda s: {"at": And(ULE(wide(w.from_), s["at"]), ULE(s["at"], wide(w.end)))} | ends(s, a.count)
        zeroing = lambda s: {"some": And(some(s) & 63 == 0, ULT(some(s), all_(s) + 64))} | w.written(some(s))
        small = lambda name: lambda s: {name: ULT(s[name], 1 << 16)} | w.written(all_(s))
        vectors = ["places", "needed", "literals", "pieces", "carried"]
        return [
            Cut("const size_t room =", is_in, forget={"at": 8}, defined=["at"]),
            Cut("auto indices =", padded),
            Loop("i < count; i += lanes16)", placing, up("i"), defined=["indices", "carried"]),
            Cut("hn::Store(hn::Max(within(places)", forget=dict.fromkeys(vectors, 2), defined=vectors),
            Loop("some < stop; some += 64)", zeroing, lambda s: ~some(s)),
            Loop("i < count; i++)", putting, up("i"), defined=["place"]),
            Loop("i < unfinished; i++)", small("i"), up("i")),
            Loop("more += 16)", lambda s: {"on": UGE(s["more"], s["from"])} | small("more")(s), up("more")),
            Loop("next += 2)", small("next"), up("next"), defined=["len"]),
            *PutTokens.cuts(self, a, 4)[1:],
        ]


class Fold(Step):
    members, writes = HASHING, ["folded"]

    def folded(self, end):
        return {"folded": ForAll(self.w.parts["folded"], lambda at: at < 33536 + end)}

    def pointer(self, gram_len):
        return If(ULE(gram_len, 8), self.w.parts["input"].region.anchor + 64, self.w.scratch.anchor + 33536)

    def number(self, s, name, value):
        return super().number(s, name.replace("result", "grams"), value)

    def call(self, s, it, values):
        super().call(s, it, values)
        return Value.of(self.pointer(values[1].term))

    def pre(self, s, a):
        return {"len": ULE(a.gramLen, 24)}

    def post(self, s, a, new, result):
        return self.folded(If(ULE(a.gramLen, 8), 0, wide(self.w.len) + 48))

    def proved(self, s, a, new, result):
        return {"result": result == self.pointer(a.gramLen)} | self.post(s, a, new, result)

    def cuts(self, a):
        folding = lambda s: {"at": And(s["at"] & 4 * self.lanes - 1 == 0, self.small(s, "at"))} | self.folded(s["at"])
        return [Loop("hashFrom + 48;", folding, up("at"))]


class Walk(Step):
    members, writes = ("candidates", "steps", "distances", "next"), ["steps", "firsts", "lasts", "count", "rest"]
    # Any of them.
    segment = BitVec("segment", 32)

    def pre(self, s, a):
        w, facts = self.w, {"hashed": And(a.hashed == self.w.hashed, ULT(self.w.from_, a.hashed), ULE(a.isShort, 1))}
        return facts | w.all_(s, "candidates", w.hashed, w.is_last)

    def is_step(self, s, it, is_first):
        def holds(step):
            found, before, equal = resized(step), resized(LShR(step, 32)) & 0xFFFF, resized(LShR(step, 48))
            goes_on = Or(is_first, found == NONE, ULE(position(found), self.before(s, it - 1)))
            return And(self.w.is_last(self.w.hashed - 1, found), ULT(before, position(found)), ULE(equal, 32), goes_on)

        return self.w.has(s, "steps", it, holds)

    def before(self, s, it):
        return resized(LShR(self.w.get(s, "steps", it), 32)) & 0xFFFF

    def walked(self, s, segment, is_in, last):
        """The steps of the segment, up to `last` in bytes."""
        w, first = self.w, self.w.get(s, "firsts", segment)
        is_range = And(w.has(s, "firsts", segment), (first | last) & 7 == 0, ULE(first, last), ULE(last, 8 * 10400))
        low, high = resized(LShR(first, 3)), resized(LShR(last, 3))
        steps = w.each(
            s, "steps", lambda it: Implies(And(is_in, ULT(it - low, high - low)), self.is_step(s, it, it == low))
        )
        return {"range": Implies(is_in, is_range)} | steps

    def segments(self, s, segment):
        w, is_in = self.w, ULT(wide(segment), self.w.get(s, "count", number(0)))
        facts = {"count": w.has(s, "count", number(0), lambda it: ULE(it, 133))}
        facts["last"] = Implies(is_in, w.has(s, "lasts", segment))
        return facts | Walk.walked(self, s, segment, is_in, w.get(s, "lasts", segment))

    def post(self, s, a, new, result):
        return self.segments(s, self.segment)

    def cuts(self, a):
        w, segment, offset = self.w, self.segment, lambda s, it: s.offset(it, self.w.targets["scratch"]) - 33536

        def goes_on(s, is_in, last, at):
            first = w.get(s, "firsts", segment)
            return Implies(And(is_in, last != first), wide(self.before(s, w.number_at(last, 8) - 1)) == at)

        def short(s, done=0):
            lasts, places = [offset(s, it) for it in s.lanes("to", 8)[:2]], s.lanes("at", 8)[:2]
            is_in = [
                And(b & 7 == 0, ULE(b - 16 * STRIDE * a, 16 * STRIDE), ULT(places[a], wide(w.hashed)))
                for a, b in enumerate(lasts)
            ]
            last, at = select(segment & 1, lasts), select(segment & 1, places)
            facts = {
                "to": And(*is_in, Not(formula(s.value("at")[:16].poison))),
                "at": goes_on(s, ULT(segment, 2), last, at),
            }
            facts["last"] = Implies(ULT(wide(segment), done), w.has(s, "lasts", segment, lambda it: it == last))
            return facts | self.walked(s, segment, ULT(segment, 2), last)

        def long(s, checked=wide(number(5)), is_full=False):
            """So many cursors have been looked after."""
            step, count, rest = offset(s, "step"), w.get(s, "count", number(0)), Value(s.memory[w.parts["rest"]])
            left, indices, places = rest.lanes(8)[0], rest.lanes(8)[6:], s.lanes("at", 8)
            cursor, is_in = s["cursor"], ULT(wide(segment), count)
            is_open, here = select(cursor, indices) == wide(segment), step + 8 * STRIDE * wide(cursor)
            last = If(is_open, here, w.get(s, "lasts", segment))
            is_over = Or(left == 0, is_full)
            return {
                "defined": And(Not(formula(rest.poison)), w.has(s, "count", number(0))),
                "count": And(ULT(count - 5, 129), ULE(left, wide(w.hashed - w.from_))),
                "left": Or(left == 0, ULE(left + 64 * (count - 5), 8192)),
                "at": And([ULT(it, wide(w.hashed)) for it in places]),
                "indices": And([Or(ULT(it, count), And(it == count, is_over)) for it in indices]),
                "full": And([Implies(And(is_full, ULT(a, checked)), b == count) for a, b in enumerate(indices)]),
                "busy": s["busy"] == sum(If(it == count, BitVecVal(0, 64), 1) for it in indices),
                "cursor": And(
                    ULT(cursor, 5),
                    *(Implies(And(is_in, b == wide(segment)), cursor == a) for a, b in enumerate(indices)),
                ),
                "lane": Implies(is_in, And(UGE(w.get(s, "firsts", segment), here - step), ULE(last, here))),
                "last": Implies(And(is_in, Not(is_open)), w.has(s, "lasts", segment)),
                "on": goes_on(s, And(is_in, is_open), last, select(cursor, places)),
            } | self.walked(s, segment, is_in, last)

        def rounds(s, more=0):
            step = offset(s, "step") - 8 * more
            facts = {"step": And(step & 31 == 0, ULT(step, 8 * 2048), ULE(more + 0 * step, 4))}
            lasts = enumerate(s.lanes("to", 8) * is_neon)
            return facts | {a: offset(s, b) == offset(s, "step") + 8 * STRIDE * a for a, b in lasts} | long(s)

        def checking(s):
            step = offset(s, "step")
            facts = {"step": And(step & 31 == 0, ULE(step, 8 * 2048), (s["isFull"] == 1) == (step == 8 * 2048))}
            return facts | long(s, s["c"], s["isFull"] == 1)

        def found(s):
            pairs = zip(s.lanes("earlier", 8), s.lanes("at", 8))
            return dict(enumerate(And(ULT(b, 1 << 32), w.is_last(resized(a), resized(b))) for a, b in pairs))

        def take(s):
            return {
                "cursor": If(
                    w.get(s, "count", number(0)) == wide(segment), resized(s["operator().cursor"]), s["cursor"]
                )
            }

        each = lambda count: lambda s: [s["c"] == it for it in range(count + 1)]
        left = lambda s: ~(offset(s, s.lanes("to", 8)[0]) + offset(s, s.lanes("to", 8)[1]))
        places, is_neon = dict.fromkeys(["at", "to"], [range(0, 16, 8)]), "NEON" in self.function.name
        cuts = [Note("Comparison comparisons[cursors];", lemmas=found)] * (not is_neon) + [
            Loop("bool areBusy = true;", short, left, forget=places),
            NthLoop("c < few; c++) {", lambda s: short(s, s["c"]), up("c"), each(2), keeps_cases=True),
            Loop("while (isBusy(c))", lambda s: short(s, s["c"]), left, forget=places),
        ]
        return cuts + [
            Note("const size_t len =", note=lambda s: {"cursor": number(0)}),
            Note("segments.index[cursor] =", note=take),
            Loop(
                "i < stepsBetweenChecks;",
                rounds,
                lambda s: ~offset(s, "step"),
                forget={"at": 8, "cursor": 4, "busy": 8},
                defined=["at", "busy"],
                note=lambda s: {"began": offset(s, "step")},
            ),
            NthLoop(
                "i < stepsBetweenChecks;",
                lambda s: rounds(s, s["i"]) | {"began": offset(s, "step") == s["began"] + 8 * s["i"]},
                up("i"),
                defined=["at"],
                note=lambda s: {"earlier": s["at"]},
            ),
            NthLoop("c < cursors; c++) {", checking, up("c"), each(5), defined=["at", "busy"], within="Walk"),
        ]


class Link(Step):
    members, writes, alike = HASHING, ["links"], {"found": 64}

    def back(self, slot, end):
        return resized(resized(self.w.stamp + 63 + end - slot & self.w.link_mask, 16))

    def linked(self, s, end, len_, applies=True):
        """So many positions in front of `end` have theirs."""
        mask = self.w.link_mask
        return self.w.all_(
            s, "links", lambda it: And(applies, ULE(it, mask), ULT(self.back(it, end), least(len_, mask - 8)))
        )

    def pre(self, s, a):
        w = self.w
        facts = {"links exist": And(w.has_links, a.found == 0)}
        return facts | w.all_(s, "candidates", lambda it: ULT(it - 64, w.len)) | self.linked(s, 0, w.linked)

    def post(self, s, a, new, result):
        return self.linked(s, self.w.len, self.w.linked + self.w.len)

    def cuts(self, a):
        w = self.w
        done = lambda s, at: self.linked(s, resized(at), w.linked + resized(at))

        def linking(s):
            to = s.offset("to", w.parts["links"]) == 2 * (s["slot"] + s["at"] - s["began"])
            facts = {"to": to, "at": And(ULE(s["began"], s["at"]), ULT(s["at"], s["stop"] + self.lanes))}
            return facts | done(s, least(s["at"], s["stop"]))

        return [
            Loop(
                "at < len;)",
                lambda s: {"at": ULE(s["at"], wide(w.len))} | done(s, s["at"]),
                up("at"),
                note=lambda s: {"began": s["at"]},
            ),
            Loop("at < stop; at += lanes32", linking, up("at")),
        ]


class Merge(Walk):
    members, writes = Step.members, ["starts", "ends", "distances", "next"]

    def pre(self, s, a):
        return {"end": a.end == self.w.end} | self.segments(s, self.segment)

    def is_match(self, s, it, start):
        w = self.w
        is_in = And(ULE(w.from_, start), ULE(start, w.end), w.has(s, "ends", it, lambda it: ULE(it, w.end)))
        return And(is_in, ULE(start, w.get(s, "starts", it - 1)), w.has(s, "distances", it, is_scaled))

    def matches(self, s, count):
        w = self.w

        def holds(it, start):
            is_end = And(
                start == w.end,
                w.has(s, "ends", it, lambda it: it == w.end),
                w.has(s, "distances", it, lambda it: it == 0),
            )
            return And(
                Implies(it < 0, start == 0x7FFF),
                Implies(it == 0, is_end),
                Implies(it > 0, Merge.is_match(self, s, it, start)),
            )

        return {"few": ULT(count - 1, INDEX)} | w.all_(s, "starts", lambda it: ULT(it + 32, count + 32), holds)

    def post(self, s, a, new, result):
        return self.matches(s, result)

    def cuts(self, a):
        w, offset, lanes = self.w, lambda s, it: s.offset(it, self.w.targets["scratch"]) - 33536, 2 * self.lanes

        def is_due(s, it, count):
            return And(ULT(it - 1, count - 1), w.is_distance(w.get(s, "distances", it), w.get(s, "ends", it)))

        def unfinished(s, is_in, count):
            return w.all_(s, "next", is_in, lambda _, it: is_due(s, it, count))

        def merged(s, count):
            facts = {"small": And(self.small(s, "count"), ULT(s["unfinished"], wide(count)))}
            return facts | self.matches(s, count) | unfinished(s, s["unfinished"], count)

        def enter(s):
            """What holds for any segment."""
            steps = w.parts["steps"]
            s.memory[steps] = Unknown(steps.name, None)
            s.run.assume_all(s, lambda s: self.segments(s, resized(s["segment"])))
            return {}

        def within(s):
            first, last = (w.get(s, it, resized(s["segment"])) for it in ("firsts", "lasts"))
            step, stop = offset(s, "step"), offset(s, "stop")
            return {"steps": And((step | stop) & 7 == 0, ULE(first, step), ULE(step, stop), ULE(stop, last))}

        def trimming(s):
            return within(s) | {
                "some": Or(s["step"] != s["stop"], offset(s, "stop") == w.get(s, "lasts", resized(s["segment"])))
            }

        def in_order(s, more=0):
            step, count = w.number_at(offset(s, "step"), 8) + more, resized(s["count"]) + more
            found = resized(w.get(s, "steps", step))
            lowest = 64 + distance(found) - least(w.reach, distance(found))
            start = most(self.before(s, step) + 1, least(position(found), lowest))
            return {"order": Or(UGE(wide(count), s["last"]), ULE(start, w.get(s, "starts", count - 1)))}

        def copying(s):
            step, (first, last) = offset(s, "step"), (w.get(s, it, resized(s["segment"])) for it in ("firsts", "lasts"))
            facts = {"count": And(ULE(s["last"], INDEX), ULT(s["count"], s["last"] + lanes))}
            facts["step"] = And(step & 7 == 0, ULE(first, step), ULT(step, 1 << 17))
            left = resized(LShR(last, 3)) - w.number_at(step, 8)
            facts["left"] = Or(
                UGE(s["count"], s["last"]), And(ULE(step, last), ULE(resized(s["last"] - s["count"]), left))
            )
            return facts | in_order(s) | merged(s, least(resized(s["count"]), resized(s["last"])))

        new_count = lambda s: least(resized(s["count"]) + lanes, resized(s["last"]))

        def loaded(s):
            step, last = w.number_at(offset(s, "step"), 8), resized(LShR(w.get(s, "lasts", resized(s["segment"])), 3))
            is_step = lambda it: And(ULT(step + it, last), self.is_step(s, step + it, it == 0))
            return {it: And(clauses(Implies(ULT(s["count"] + it, s["last"]), is_step(it)))) for it in range(lanes + 1)}

        def copied(s):
            new = [resized(s["count"]) + it for it in range(lanes)]
            is_match = lambda it: w.has(s, "starts", it, partial(self.is_match, s, it))
            return {
                f"match {a}": And(clauses(Implies(ULT(wide(b), s["last"]), is_match(b)))) for a, b in enumerate(new)
            }

        def stored(s):
            count, end = resized(s["count"]), new_count(s)
            is_fine = lambda a, b: And(Not(formula(b.poison)), ULE(b.term, 32), Or(b.term != 32, is_due(s, a, end)))
            equal = enumerate(s.value("equal").split(2))
            facts = {a: And(clauses(Implies(ULT(count + a, end), is_fine(count + a, b)))) for a, b in equal}
            return copied(s) | facts | in_order(s, lanes) | self.matches(s, end) | unfinished(s, s["unfinished"], end)

        def noting(s):
            count, bits, end = resized(s["count"]), s["bits"], new_count(s)
            due = [Implies(LShR(bits, 2 * it) & 1 == 1, is_due(s, count + it, end)) for it in range(lanes)]
            left = sum(resized(LShR(bits, 2 * it) & 1, 5) for it in range(lanes))
            facts = {"bits": And(bits & ~(0x55555555 >> 32 - 2 * lanes) == 0, *due)}
            facts["unfinished"] = And(self.small(s, "unfinished"), ULT(resized(s["unfinished"]) + resized(left), end))
            return facts | unfinished(s, s["unfinished"], end)

        def extending(s):
            is_in = lambda it: Or(ULT(wide(it), s["kept"]), And(UGE(wide(it), s["i"]), ULT(wide(it), s["unfinished"])))
            facts = {"kept": And(ULE(s["kept"], s["i"]), ULE(s["i"], s["unfinished"]))}
            return facts | self.matches(s, resized(s["count"])) | unfinished(s, is_in, resized(s["count"]))

        touch = lambda s: {"match": ULT(w.get(s, "starts", resized(s["match"])), 1 << 16)}
        return [
            Loop(
                "segment < segments.count",
                lambda s: {"segment": self.small(s, "segment")} | merged(s, resized(s["count"])),
                up("segment"),
                note=enter,
            ),
            Loop("while (step < stop &&", within, lambda s: ~offset(s, "step"), defined=["step", "stop"]),
            Loop("while (step + 1 < stop &&", trimming, lambda s: offset(s, "stop")),
            Loop(
                "count < last; count += lanes16",
                copying,
                up("count"),
                lemmas=loaded,
                forget={"last": 8},
                defined=["last"],
            ),
            Cut("uint32_t bits =", stored, forget={"equal": 2}),
            Loop("for (size_t i = 0; i < 2; i++) {", noting, lambda s: s["bits"], forget={"bits": 4}, defined=["bits"]),
            Loop("round++)", lambda s: merged(s, resized(s["count"])), up("round")),
            Loop("i < unfinished; i++)", extending, up("i")),
            Note("const size_t scaled =", lemmas=touch),
        ]


class Choose(Merge):
    # Fewer start within a match.
    overlap = 480
    writes = [*Merge.writes, "alive"]
    options = {
        "variables": {
            a: lambda b=b: [with_bits(Cells(0, *b, False))] for a, b in [("saved", (4096, 4)), ("prepared", (512, 2))]
        }
    }

    def are_few(self, s, count):
        is_behind = lambda it, end: And(
            self.w.has(s, "starts", it), UGT(self.w.get(s, "starts", it - self.overlap), end)
        )
        return self.w.all_(s, "ends", lambda it: And(UGE(it, self.overlap), ULT(it, count)), is_behind)

    def pre(self, s, a):
        return {"end": a.end == self.w.end} | self.matches(s, a.count)

    def post(self, s, a, new, result):
        spare = lambda it: Or(ULT(it, a.count), self.w.get(s, "alive", it) == 0)
        return {"first": self.w.follows(s, result, self.w.from_)} | self.w.chain(s, also=spare)

    def cuts(self, a):
        w, lanes = self.w, 2 * self.lanes
        start, end = lambda s, it: w.get(s, "starts", it), lambda s, it: w.get(s, "ends", it)
        behind = lambda it: w.end - it << 17

        def follows(s, it, at):
            return Or(it == 0, And(ULT(it, a.count), UGE(end(s, it), most(start(s, it), at) + 3)))

        def cutting(s):
            facts = {"i": And(s["i"] & lanes - 1 == 0, ULE(self.overlap, s["i"]), self.small(s, "i"))}
            return facts | self.matches(s, a.count) | self.are_few(s, least(resized(s["i"]), a.count))

        def padded(s, done, distances):
            is_pad = lambda it, done: And(UGE(it, a.count), ULT(it, resized(done)))
            facts = self.matches(s, a.count) | self.are_few(s, a.count)
            is_last = lambda it, value: And(
                value == 1, ULE(1, start(s, it - 1)), w.has(s, "ends", it, lambda it: it == 0)
            )
            facts["starts"] = both(facts, w.all_(s, "starts", lambda it: is_pad(it, done), is_last))
            return facts | w.all_(s, "distances", lambda it: is_pad(it, distances), lambda _, it: it == 0)

        def padding(step, rest):
            return lambda s: {"i": And(s["i"] - wide(a.count) & step - 1 == 0, ULE(s["i"] - wide(a.count), 16))} | rest(
                s
            )

        def ends_in(s, it, other):
            return And(ULT(it - other, self.overlap), ULE(other, it), Or(other == it, ULE(start(s, other), end(s, it))))

        def prepared(s, done, narrow, wide_):
            """From `done` on."""
            index = lambda cell, lane: (done & -16) + ((LShR(cell, 7) << 4) + lane - (done & -16) & 31)

            def is_other(it, slot):
                other = it - (it - slot & 511)
                return And(ULT(slot, 512), ends_in(s, it, other), UGT(start(s, other - 1), end(s, it)))

            def holds(cell):
                it, own = index(cell, LShR(cell, 1) & 15), index(cell, cell & 15)
                value = Concat(*(w.cell(s, "prepared", cell + half).term for half in (1, 0)))
                cost = value - behind(end(s, it)) + it
                is_cost = And(cost & INDEX == 0, ULT(cost, 3 << 28), Or(UGE(it - 1, a.count - 1), UGE(cost, 33 << 13)))
                kinds = [value == behind(end(s, it)), is_cost, value == behind(start(s, it))]
                return And(
                    Implies(And(cell & 96 != 96, ULT(it, wide_)), w.has(s, "prepared", cell)),
                    *(Implies(And(cell & 97 == 32 * a, ULT(it, wide_)), b) for a, b in enumerate(kinds)),
                    Implies(
                        And(cell & 112 == 96, ULT(own, narrow)), w.has(s, "prepared", cell, partial(is_other, own))
                    ),
                )

            return w.each(s, "prepared", holds)

        def is_best(s, best, it):
            """Of the matches in front of it."""
            first = best & INDEX
            is_later = Or(first == 0, UGE(start(s, first), start(s, it - 1)))
            is_small = If(
                it == 0, best == 0, And(ULE(start(s, it - 1), w.end), ULE(best, behind(start(s, it - 1)) + INDEX))
            )
            return And(is_small, follows(s, first, number(0)), is_later)

        def saved(s, done, ready, best):
            def holds(cell):
                it, value, without = (
                    done - 1 - (done - 1 - cell & 511),
                    w.get(s, "saved", cell),
                    w.get(s, "saved", cell + 512),
                )
                is_done, has = And(ULT(done - 1 - it, self.overlap), ULT(it, done), ULT(it, a.count)), w.has(
                    s, "saved", cell
                )
                pays = Or(it == 0, value + behind(end(s, it)) + (33 << 13) <= without | INDEX)
                return And(
                    Implies(And(ULT(cell, 512), ULT(cell - done & 511, ready - done)), And(has, value == 1 << 31)),
                    Implies(
                        And(ULT(cell, 512), is_done),
                        And(has, value & INDEX == it, value <= INDEX, value + behind(start(s, it)) <= best, pays),
                    ),
                    Implies(And(UGE(cell, 512), is_done), And(has, ULE(value, best), is_best(s, value, it))),
                )

            return w.each(s, "saved", holds)

        here = lambda s: resized(s["operator().first"] + s["operator().i"])

        def preparing(s, narrow=0, wide_=0):
            narrow, wide_ = here(s) + narrow, here(s) + wide_
            facts = {"i": And(s["i"] & lanes - 1 == 0, ULE(s["i"], 16))}
            facts["indices"] = And(counts(s, "indices", 2, narrow), counts(s, "wideIndices", 4, wide_))
            return facts | prepared(s, s["done"], narrow, wide_) | saved(s, s["done"], wide_, s["most"])

        def overlapping(s, more=0, is_inside=None):
            later = s.offset("later", w.targets["scratch"])
            back = here(s) + 32 - w.number_at(later, 2)
            facts = {"later": And(later & 15 == 0, ULE(later, wide(2 * here(s) + 64)), ULE(s["overlaps"], 1))}
            facts["more"] = Or(not is_inside and s["overlaps"] == 0, ULT(back, here(s) + lanes))
            for lane, other in enumerate(map(resized, s.lanes("endsIn", 2))):
                it, seen = here(s) + lane, back + more
                if is_inside:
                    old = resized(s.lanes("earlier", 2)[lane])
                    w.relate(
                        s, "starts", [other, other - 1, it - self.overlap], [old, old - 1, it - seen, it - seen + 1]
                    )
                is_out = And(
                    ULT(it - other, seen), UGT(start(s, other - 1), end(s, it)), UGT(start(s, it - seen), end(s, it))
                )
                goes_on = Or(more == 0, is_inside[lane] == -1) if is_inside else s["overlaps"] == 1
                is_out = And(is_out, is_inside[lane] == 0) if is_inside else is_out
                facts[lane] = And(ends_in(s, it, other), Or(And(it - other == seen, goes_on), is_out))
            return facts

        def comparing(s):
            return {"back": ULE(s["back"] - 1, 8)} | overlapping(s, resized(s["back"]) - 1, s.lanes("isInside", 2))

        def choosing(s, done, ready):
            facts = {"best": is_best(s, s["best"], done)} | saved(s, done, ready, s["best"])
            return facts | w.all_(
                s, "next", least(done, a.count), lambda it, next_: follows(s, next_ & INDEX, end(s, it))
            )

        def groups(s):
            first = resized(s["first"])
            ready = If(ULT(first, a.count), first + 16, first)
            facts = {"first": And(s["first"] & 15 == 0, ULT(s["first"], wide(a.count) + 16))}
            facts["indices"] = And(counts(s, "indices", 2, ready), counts(s, "wideIndices", 4, ready))
            return facts | choosing(s, first, ready) | prepared(s, first, ready, ready)

        ready = lambda s: resized(s["first"]) + If(ULT(s["first"] + 16, wide(a.count)), number(32), 16)

        def ahead(s):
            facts = {"indices": And(counts(s, "indices", 2, ready(s)), counts(s, "wideIndices", 4, ready(s)))}
            return facts | saved(s, s["done"], ready(s), s["best"]) | prepared(s, s["done"], ready(s), ready(s))

        def next_one(s):
            it, value = resized(s["first"] + s["i"]), s["behind"]
            return {
                "at most": And(ULE(value, s["best"]), ULE(value, behind(end(s, it)) + INDEX)),
                "follows": follows(s, value & INDEX, end(s, it)),
            }

        def known(s):
            it = resized(s["first"] + s["i"])
            other = it - (it - resized(s["other"]) & 511)
            facts = {"other": And(ULE(other, it), Or(other == it, ULT(other, a.count)))}
            return facts | {a: ULE(start(s, b), w.end) for a, b in enumerate([it, other])}

        remember = lambda s: {"earlier": s["endsIn"]}
        vectors = dict(forget={"indices": 2, "wideIndices": 4}, defined=["indices", "wideIndices"])
        return [
            Loop("i < count; i += lanes16", cutting, up("i")),
            Loop("i < count + group; i += lanes16", padding(lanes, lambda s: padded(s, s["i"], a.count)), up("i")),
            Loop(
                "i < count + group; i += lanes32",
                padding(self.lanes, lambda s: padded(s, a.count + 16, s["i"])),
                up("i"),
            ),
            Note("prepare(0);", note=lambda s: {"done": number(0), "most": number(0)}),
            Loop("i < group; i += lanes16", preparing, up("i"), **vectors),
            Loop(
                "overlaps; later -= 8",
                overlapping,
                lambda s: s.offset("later", w.targets["scratch"]),
                forget={"endsIn": 2},
                defined=["endsIn", "overlaps"],
                note=remember,
            ),
            Loop(
                "back <= 8;",
                comparing,
                up("back"),
                forget={"endsIn": 2, "isInside": 2},
                defined=["endsIn", "isInside"],
                note=remember,
            ),
            Loop(
                "half < 2;",
                lambda s: preparing(s, lanes, self.lanes * resized(s["half"])),
                up("half"),
                lambda s: [s["half"] == it for it in range(3)],
                **vectors,
            ),
            Loop(
                "first += group)",
                groups,
                up("first"),
                note=lambda s: {"done": resized(s["first"]), "most": s["best"]},
                **vectors,
            ),
            Cut("const auto& from =", ahead, **vectors),
            Loop(
                "i < group; i++)",
                lambda s: {"i": ULE(s["i"], 16)} | choosing(s, resized(s["first"] + s["i"]), ready(s)),
                up("i"),
                defined=["best"],
            ),
            Note("const int32_t behind =", lemmas=known),
            Cut("next[i] = behind;", next_one, forget={"behind": 4}, defined=["behind"]),
            Note("return best & indexMask;", note=lambda s: w.mark(s, lambda it: ULT(it, a.count))),
        ]


class Extend(Link):
    members, writes = Step.members, ["starts", "ends", "distances", "next", "alive"]

    def chain(self, s, a, spare):
        is_alive = lambda it: And(a.match != 0, self.w.get(s, "alive", it) != 0)
        return self.w.chain(s, is_alive, lambda it: Or(ULT(it, spare), Not(is_alive(it))))

    def pre(self, s, a):
        w = self.w
        facts = {
            "links exist": w.has_links,
            "small": And(ULT(a.gramLen - 3, 22), ULE(a.least, 14), ULT(a.spare - 1, INDEX)),
        }
        facts["first"] = w.follows(s, a.match, w.from_)
        return facts | Link.post(self, s, a, a, 0) | self.chain(s, a, a.spare)

    def post(self, s, a, new, result):
        return {"first": self.w.follows(s, a.match, self.w.from_), "bool": ULE(result, 1)} | self.chain(
            s, a, number(INDEX + 1)
        )

    def cuts(self, a):
        w = self.w
        alive, end = lambda s, it: w.get(s, "alive", it) != 0, lambda s, it: w.get(s, "ends", it)

        def extending(s):
            """Up to `match` only the chain is alive."""
            at, match, spare = (resized(s[it]) for it in ("at", "match", "spare"))

            def is_apart(it):
                next_ = w.get(s, "next", it) & INDEX
                is_earlier = Or(next_ == match, And(next_ != 0, ULE(end(s, next_), at)))
                is_later = Or(it == match, UGT(end(s, it), end(s, match)))
                return Implies(alive(s, it), And(ULT(it, spare), If(ULE(end(s, it), at), is_earlier, is_later)))

            return {
                "small": And(
                    self.small(s, "at", "match", "spare"), ULT(spare - 1, INDEX), (match == 0) == (a.match == 0)
                ),
                "match": And(ULE(w.from_, at), ULE(at, w.end), w.follows(s, match, at)),
                "first": And(w.follows(s, a.match, w.from_), Or(a.match == match, ULE(end(s, a.match), at))),
                "budget": And([And(s[it] > -(1 << 20), s[it] < 1 << 40) for it in ("patience", "credit")]),
            } | w.chain(s, also=is_apart)

        def prune(s, match, is_done):
            old = s.copy(is_frozen=True)
            stays = lambda it: And(it != match, match != 0, Or(is_done(old, it), UGT(end(old, it), end(old, match))))
            return w.mark(s, lambda it: it == match, stays)

        is_done = lambda s, it: Or(it == s["was"], ULE(end(s, it), s["began"]))

        def searching(s):
            facts = {
                "steps": And(ULE(s["steps"], 2040), s["patience"] > s["steps"] - (1 << 12), s["patience"] < 1 << 40)
            }
            return facts | {"distance": ULE(s["distance"], FAR), "saved": s["saved"] <= a.least}

        def covering(s):
            other, covered = resized(s["other"]), resized(s["covered"])
            facts = {
                "other": And(
                    self.small(s, "other", "covered"), UGE(s["covered"], s["end"]), w.follows(s, other, covered)
                )
            }
            return facts | {"saved": And(s["saved"] <= 16 * covered, s["saved"] >= -16 * covered, ULE(covered, w.end))}

        def rest(s):
            other = resized(s["other"])
            facts = {"other": And(self.small(s, "other"), w.follows(s, other, resized(s["stop"])))}
            return facts | {"saved": And(s["saved"] < 1 << 20, s["saved"] > -(1 << 20))}

        pieces = lambda s: {
            "start": And(
                ULE(s["first"], s["start"]),
                ULE(s["start"], s["end"]),
                Or(s["start"] == s["first"], UGE(s["start"], s["first"] + 258)),
            )
        }
        anchor = lambda s: {"anchor": And(ULE(s["start"], s["anchor"]), ULT(s["anchor"], wide(w.hashed)))}
        slot = lambda s: w.stamp + resized(s["anchor"] - s["distance"])
        progress = lambda s: ~Concat(resized(s["at"]), end(s, resized(s["match"])))
        return [
            Note("size_t total = 0;", note=lambda s: prune(s, a.match, lambda *_: False)),
            Loop(
                "patience > 0 && credit > 0",
                extending,
                progress,
                defined=["total", "patience", "credit", "at", "match"],
                lemmas=self.touch("match"),
                note=lambda s: {"was": resized(s["match"]), "began": resized(s["at"])},
            ),
            Cut(
                "size_t anchor =",
                pieces,
                forget={"start": 8},
                defined=["start", "first", "end", "next"],
                lemmas=self.touch("match", "next"),
            ),
            Cut("if (distance <= 4)", defined=["distance"]),
            Cut("distance = 0;", anchor, forget={"anchor": 8}, defined=["anchor"]),
            Loop("steps--, patience--", searching, lambda s: s["steps"], defined=["saved", "distance"]),
            Note(
                "distance += batch.links",
                lemmas=lambda s: {"slot": self.back(slot(s) & w.link_mask, w.len) == self.back(slot(s), w.len)},
            ),
            Cut("if (distance - 1 >= farthest)", defined=["distance"]),
            Loop(
                "other != 0 && covered < stop;",
                covering,
                up("covered"),
                defined=["saved", "other", "covered"],
                lemmas=self.touch("other"),
            ),
            Cut(
                "if (saved > least) {",
                rest,
                forget={"saved": 4, "other": 8},
                defined=["saved", "other"],
                lemmas=self.touch("other"),
            ),
            Note("scratch.next[match] = other;", note=lambda s: prune(s, resized(s["match"]), is_done)),
            Note("match = next;", note=lambda s: prune(s, resized(s["next"]), is_done)),
        ]


class Sift(Step):
    members, writes, alike = HASHING, ["news0", "first0"], {"found": 4, "longer": 4, "news": 4, "first": 2}
    # Any of those with 128 positions.
    block = BitVec("block", 32)

    def is_new(self, it, end):
        return And(self.w.is_candidate(it, least(end, self.w.hashed) - 1), UGE(position(it), self.w.from_))

    def sifted(self, s, table, applies, last=None):
        w, block, name = self.w, self.block, f"first{table}"
        first, is_done = w.get(s, name, block), last is None
        last = w.get(s, name, block + 1) if is_done else last
        is_range = And(
            w.has(s, name, block),
            Implies(is_done, w.has(s, name, block + 1)),
            ULE(first, last),
            ULE(last, least(first + 128, number(8192))),
        )
        is_in, end = lambda it: And(applies, ULT(it - first, last - first)), w.from_ + 128 * block + 128
        return {name: Implies(applies, is_range)} | w.all_(s, f"news{table}", is_in, lambda _, it: self.is_new(it, end))

    def has_block(self):
        return And(ULT(self.block, 64), ULT(self.w.from_ + 128 * self.block, self.w.hashed))

    def found(self, s, name, end, first=0):
        w = self.w
        holds = lambda at, it: If(ULT(at, w.hashed), Or(ULT(at, w.from_), w.is_own(at, it)), it == 0)
        return w.all_(s, name, lambda it: And(UGE(it, w.from_ - first), ULT(it, end)), holds)

    def pre(self, s, a):
        w, end = self.w, self.w.hashed + 128
        facts = {"range": And(vars(a)["from"] == w.from_, a.to == w.hashed, a.found == 0)}
        return facts | self.found(s, "candidates", end, 1) | self.found(s, "longer", end)

    def post(self, s, a, new, result):
        return self.sifted(s, 0, self.has_block())

    def cuts(self, a):
        w, block = self.w, self.block

        def sifting(s, began):
            at, count, first = (
                resized(s["at"]),
                resized(s["count"]),
                s.offset("first", w.parts["first0"]) - w.parts["first0"].start,
            )
            now = LShR(began - w.from_, 7)
            last = If(block == now, count, w.get(s, "first0", block + 1))
            return {
                "at": And(
                    self.small(s, "at", "count"),
                    ULE(w.from_, began),
                    began - w.from_ & 127 == 0,
                    first == wide(2 * now),
                ),
                "count": Or(count == 0, ULE(count + w.from_, least(at, w.hashed))),
                "earlier": Implies(ULT(block, now), And(w.has(s, "first0", block + 1), ULE(last, count))),
                "now": w.has(s, "first0", now, lambda it: And(ULE(it, count), ULE(count, it + at - began))),
            } | self.sifted(s, 0, ULE(block, now), last)

        steps = lambda s: {"steps": And(s["stop"] - s["at"] & self.lanes - 1 == 0, ULE(s["stop"] - s["at"], 128))}
        return [
            Loop("at < to; *++first", lambda s: sifting(s, resized(s["at"])), up("at")),
            Loop("at != stop;", lambda s: steps(s) | sifting(s, resized(s["stop"]) - 128), up("at")),
        ]


class Spread(Step):
    writes = ["near", "symbols", "longest"]

    def fits(self, row, rung, it):
        return Or(UGT(it, FAR), ULE(row + rung + 3, self.w.end))

    def rows(self, s, count, *names):
        w, symbols = self.w, self.w.parts["symbols"]
        facts = w.all_(s, "near", 16 * count, lambda at, it: self.fits(LShR(at, 4), at & 15, it))
        facts["symbols"] = ForAll(symbols, lambda at: at < symbols.start + wide(16 * count))
        facts |= w.all_(s, "longest", w.end + 128, lambda _, it: ULE(LShR(it, 32), wide(w.end)))
        facts |= w.all_(s, "ending", w.end + 128, lambda at, it: Or(it == -1, ULE(at + 18, w.end)))
        return {"count": ULT(count, w.end + 128)} | {it: facts[it] for it in names or self.writes}

    def pre(self, s, a):
        return {"range": And(ULT(vars(a)["from"] - 1, a.ready), ULE(a.to, a.ready))} | self.rows(s, a.ready)

    def post(self, s, a, new, result):
        return self.rows(s, new.ready)

    def cuts(self, a):
        def spreading(s):
            row = enumerate(s.lanes("low", 2) + s.lanes("high", 2))
            facts = {"at": And(ULE(s["at"] - 1, wide(a.ready)), ULE(LShR(s["longest"], 32), wide(self.w.end)))}
            return (
                facts
                | {"row": And([self.fits(resized(s["at"]) - 1, a, resized(b)) for a, b in row])}
                | self.rows(s, a.ready)
            )

        return [
            Loop(
                "at < to; at++)",
                spreading,
                up("at"),
                forget={"low": 2, "high": 2},
                defined=["symbols", "low", "high", "longest"],
            )
        ]


class NoteMatches(Spread, Sift):
    symbol, members, writes, sets, notes = "Note", Step.members, [*Spread.writes, "ending"], ["ready"], NEWS

    def __init__(self, world, function):
        super().__init__(world, function)
        self.options = {"variables": {"news": world.parts["new found"].region}}

    def pre(self, s, a):
        w, from_ = self.w, a.ready
        facts = {
            "from": And(vars(a)["from"] == from_, ULE(w.from_, from_), ULT(from_, w.to), from_ - w.from_ & 127 == 0)
        }
        facts["tables"] = And(a.end == w.end, ULE(a.tables, 7), Or(a.tables == 0, ULT(from_, w.hashed)))
        news = (self.sifted(s, it, And(ULT(it, a.tables), self.has_block())) for it in range(7))
        return reduce(or_, news, facts | self.rows(s, from_))

    def given(self, s, a):
        return {"block": self.block == LShR(a.ready - self.w.from_, 7)}

    def post(self, s, a, new, result):
        return {"ready": new.ready == a.ready + 128} | self.rows(s, new.ready)

    def cuts(self, a):
        w, end, count = self.w, given("ready") + 128, lambda s: resized(s["count"])
        found = lambda s, count: w.all_(s, "new found", count, lambda _, it: self.is_new(it, end))
        get = lambda s, name, it: w.get(s, f"new {name}", it)
        reaches = lambda far, start: ULE(far + 64, least(w.history, FAR + 64) + start)

        def copying(s):
            first, last = (w.get(s, f"first{s['table']}", self.block + it) for it in (0, 1))
            facts = {"i": And(ULE(wide(first), s["i"]), ULT(s["i"], wide(last) + self.lanes))}
            return facts | found(s, count(s) + least(resized(s["i"]), last) - first)

        def comparing(s):
            facts = w.all_(s, "new starts", s["i"], lambda _, it: ULE(it, 31))
            return {"i": ULE(s["i"], s["count"])} | facts | w.all_(s, "new equal", s["i"], lambda _, it: ULE(it, 32))

        def padded(s):
            holds = lambda at, it: If(ULT(at, count(s)), self.is_new(it, end), it == 0)
            return w.all_(s, "new found", count(s) + self.lanes, holds)

        def is_long(s, it):
            start, stop, far = get(s, "starts", it), get(s, "equal", it), LShR(get(s, "distances", it), 16)
            return And(
                ULT(it, count(s)),
                ULT(start, end),
                ULE(start + 19, stop),
                ULE(stop, w.end),
                ULE(far, FAR),
                reaches(far, start),
            )

        def is_measured(s, at, it):
            start, missing = it & 0xFFFF, LShR(it, 16)
            is_in = And(
                ULE(w.from_, start),
                ULT(start, end),
                ULE(missing, 16),
                Or(missing == 16, ULE(start + 18 - missing, w.end)),
            )
            return And(is_in, *(w.has(s, f"new {name}", at) for name in ("equal", "distances", "symbols")))

        def measuring(s):
            done = resized(s["i"])
            is_raw = lambda at, it: And(ULE(it, 31), w.has(s, "new equal", at, lambda it: ULE(it, 32)))
            holds = lambda at, it: If(ULT(at, done), is_measured(s, at, it), is_raw(at, it))
            facts = {
                "i": And(s["i"] & self.lanes - 1 == 0, ULT(s["i"], s["count"] + self.lanes), ULE(s["longer"], s["i"]))
            }
            facts |= w.all_(s, "new starts", count(s) + self.lanes, holds)
            return facts | w.all_(s, "new longer", s["longer"], lambda _, it: And(ULT(it, done), is_long(s, it)))

        def measured(s):
            new = [(resized(s["i"]) + at, len_) for at, len_ in enumerate(s.lanes("lens", 4))]
            is_fine = lambda it, len_: And(is_measured(s, it, get(s, "starts", it)), Implies(len_ > 18, is_long(s, it)))
            return {at: And(clauses(is_fine(*it))) for at, it in enumerate(new)}

        def noting(s):
            at, missing = resized(s["at"]), resized(s["missing"])
            is_in = And(
                ULT(s["at"], wide(end)), ULE(s["missing"], 16), Or(missing == 16, ULE(at + 18 - missing, w.end))
            )
            return {"at": is_in, "i": ULT(s["i"], s["count"])} | self.rows(s, end)

        def sooner(s):
            start = resized(s["start"])
            is_in = And(ULE(wide(w.from_), s["start"]), ULE(s["start"], wide(get(s, "starts", resized(s["i"])))))
            return {"start": And(is_in, reaches(resized(s["distance"]), start), ULE(s["more"], 31))}

        tables = lambda s: {"count": And(ULE(s["count"], 128 * s["table"]), ULE(s["table"], wide(a.tables)))} | found(
            s, count(s)
        )
        touch = lambda s: {"i": ULT(get(s, "starts", resized(s["i"])) & 0xFFFF, end)}
        return [
            Note("const hn::Full128<uint8_t> sixteen;", note=lambda s: {"ready": end}),
            Loop(
                "at < from + atOnce; at++)",
                lambda s: {"at": ULE(s["at"] - wide(a.ready), 128)} | self.rows(s, resized(s["at"])),
                up("at"),
            ),
            Loop(
                "table < tables; table++)",
                tables,
                up("table"),
                lambda s: [s["table"] == it for it in range(8)],
                keeps_cases=True,
                defined=["count"],
            ),
            Loop("i < first[1];", copying, up("i"), defined=["i"]),
            Loop(
                "i < count; i++) {",
                lambda s: {"few": ULE(s["count"], 896)} | found(s, count(s)) | comparing(s),
                up("i"),
                joins_cases=True,
            ),
            Cut("const hn::Full128<uint16_t> eight;", padded),
            Loop("i < count; i += lanes32)", measuring, up("i"), defined=["longer"]),
            Note("const size_t bits =", lemmas=measured),
            Cut(
                "const auto symbols = hn::Or(",
                noting,
                forget={"at": 8, "missing": 8},
                defined=["at", "missing", "i"],
                lemmas=touch,
            ),
            NthLoop("i < count; i++)", lambda s: {"i": ULE(s["i"], s["count"])} | self.rows(s, end), up("i")),
            Note("const uint64_t known =", note=lambda s: {"all": s["longer"]}),
            Loop(
                "while (longer != 0)",
                lambda s: {"longer": ULE(s["longer"], s["all"])} | self.rows(s, end),
                lambda s: s["longer"],
            ),
            Loop(
                "start -= more)",
                sooner,
                lambda s: 2 * s["start"] + LShR(s["more"] + 1, 5),
                defined=["start", "more", "i", "distance"],
            ),
        ]


class FollowPath(Spread):
    writes = ["starts", "ends", "distances", "next", "alive"]

    def lens(self, s, first):
        is_len = lambda at, it: Or(it == 1, ULE(it - 3, 15), And(ULE(it - 19, 258 - 19), ULE(at + it, self.w.end)))
        return self.w.all_(s, "lens", lambda it: And(UGE(it, first), ULT(it, self.w.to)), is_len)

    def pre(self, s, a):
        w = self.w
        return (
            {"range": And(a.at == w.from_, a.to == w.to)}
            | self.rows(s, w.to, "near", "longest")
            | self.lens(s, w.from_)
        )

    def post(self, s, a, new, result):
        spare = lambda it: Or(ULT(it, INDEX // 2), self.w.get(s, "alive", it) == 0)
        return {"first": self.w.follows(s, result, self.w.from_)} | self.w.chain(s, also=spare)

    def cuts(self, a):
        last = lambda s: resized(s["count"]) - 1
        return [
            Loop("while (at < to)", lambda s: TakeFirst.taken(self, s, last(s), 3), up("at"), defined=["at", "count"]),
            Note("return count > 1;", note=lambda s: self.w.mark(s, lambda it, last=last(s): ULE(it, last))),
        ]


class Count(Step):
    """As `deflate.count_()` proves."""

    writes = ["latest"]

    def pre(self, s, a):
        return {"start": a.tokens == 0} | self.w.written(4 * wide(a.count))


class SetPrices(Step):
    writes, alike = ["prices"], {"prices": 32}

    def __init__(self, world, function):
        super().__init__(world, function)
        self.code = Code(0, 288, 288, 14, 2 * self.lanes, False)
        self.options = {"variables": {"both": lambda: [Hostile(0, 576, True)], "code": lambda: self.code.parts}}

    def any_value(self, s, name, size, variable):
        if name in ("known", "latest"):
            return Value.of(self.w.parts["known"].region.anchor)
        return super().any_value(s, name, size, variable)

    def arguments(self, s, values, without=None):
        return SimpleNamespace(
            **vars(super().arguments(s, values, without)), is_set=self.w.has(s, "prices", number(320))
        )

    def low(self, s, name="prices", count=number(320), is_set=True, more=number(0)):
        is_in = lambda it: Or(ULT(it, most(count, more)), And(is_set, it == 320))
        return self.w.all_(s, name, is_in, lambda at, it: Or(UGE(at, count), ULE(it, 104)))

    def are_counts(self, it):
        at = lambda name: it == self.w.parts[name].region.anchor
        return Or(And(self.w.has_known, at("known")), at("none"), at("latest"))

    def pre(self, s, a):
        return {"counts": And(self.are_counts(a.known), self.are_counts(a.latest))}

    def post(self, s, a, new, result):
        return self.low(s, is_set=a.is_set)

    def make_code(self, s, it, values):
        """As `deflate_codes.make_code()` proves."""
        frequencies, count, longest, code = values
        s.span(frequencies, 576, False)
        s.require("it is for literals", And(count.term == 288, longest.term == 14, code.term == s.address_of("code")))
        s.memory[self.code.used] = Value.of(s.fresh("used", 32)).bytes
        s.run.assume_all(s, self.code.made)
        return Value.of(s.fresh("bits", 32))

    def cuts(self, a):
        low, lanes = lambda s, *some: self.low(s, "prices", some[0], a.is_set, *some[1:]), 2 * self.lanes
        ends = lambda s: [s["began"], If(s["began"] == 0, number(288), 320)]
        within = lambda s, step=1: {"i": And(ULE(ends(s)[0], s["i"]), ULE(s["i"], ends(s)[1]), s["i"] & step - 1 == 0)}
        done = lambda s: [0, 288, 320][s.pointer(s["__begin2"]).offset // 8]
        cases = lambda s: [s.pointer(s["__begin2"]).offset == it for it in (0, 8, 16)]
        left = lambda s: s["__end2"] - s["__begin2"]
        all_ = lambda name: lambda s: {"i": self.small(s, name)} | low(s, number(320))
        return [
            Loop(
                "for (auto [from, to] :",
                lambda s: low(s, If(left(s) == 16, 0, If(left(s) == 8, number(288), 320))),
                left,
                cases,
                {"__begin2": 8},
                keeps_cases=True,
            ),
            Note("uint32_t total = 0;", note=lambda s: {"began": number(done(s))}),
            Loop("i < to; i++)", lambda s: within(s) | low(s, s["began"], s["i"]), up("i")),
            Loop("i < to; i += lanes16)", lambda s: within(s, lanes) | low(s, s["i"], ends(s)[1]), up("i")),
            Loop("i < 286;", variant=up("i")),
            Loop("i < code.used;", all_("i"), up("i")),
            Loop("i < 320; i++)", lambda s: all_("i")(s) | {"late": UGE(s["i"], 2)}, up("i")),
        ]


class FindPath(FollowPath, SetPrices):
    writes = ["costs", "lens", "prices"]

    def __init__(self, world, function):
        super().__init__(world, function)
        tables = {a: lambda b=b: [with_bits(Cells(0, 256 * b, b, False))] for a, b in [("lengths", 4), ("literals", 2)]}
        self.options = {"variables": tables | {"matches": lambda: [with_bits(Cells(0, 512, 16, False))]}}

    def pre(self, s, a):
        w = self.w
        facts = {
            "range": And(a.bytes == 0, vars(a)["from"] == w.from_, a.to == w.to, a.end == w.end, ULT(w.from_, w.to))
        }
        return facts | self.rows(s, w.to, "symbols", "longest") | self.low(s)

    def post(self, s, a, new, result):
        return self.lens(s, self.w.from_) | self.low(s)

    def cuts(self, a):
        w, signed, at = self.w, partial(SignExt, 2), lambda s: resized(s["FindPath.at"])

        def is_small(it, at, more=0):
            limit = resized(0x23000000 + more + (8704 - at << 14), it.size())
            return And(it <= limit, it >= -limit)

        def costs(s, first):
            return w.all_(
                s, "costs", lambda it: And(UGE(it, first), ULE(it, w.end + 18)), lambda _, it: is_small(it, first)
            )

        def pricing(s):
            tables = (w.all_(s, name, s["i"], lambda _, it: ULT(it, 4096)) for name in ("lengths", "literals"))
            return {"i": ULE(s["i"], 256)} | or_(*tables)

        def ending(s):
            facts = {"at": And(ULE(wide(w.to) - 1, s["at"]), ULE(s["at"], wide(w.end) + 18))}
            facts["sum"] = ULE(s["sum"], 10240 + (wide(w.end + 18 - at(s)) << 16))
            return facts | w.all_(
                s, "costs", lambda it: And(UGT(it, at(s)), ULE(it, w.end + 18)), lambda _, it: ULT(it, 0x22000000)
            )

        def is_within(s, here):
            stop = resized(LShR(w.get(s, "longest", here), 32))
            return w.has(s, "lens", here, lambda it: Or(ULT(it, 24), And(ULE(it, 258), ULE(here + it, stop))))

        def prepared(s, here, unless):
            return w.all_(s, "matches", lambda it: And(Not(unless), LShR(it, 4) == LShR(here, 3) & 1))

        def is_inside(s, here):
            return And(w.get(s, "longest", here - 8) == w.get(s, "longest", here), UGE(w.get(s, "lens", here), 24))

        def path(s):
            relative = [is_small(signed(s["base"]) + signed(s[it]), at(s)) for it in ("cost", "later")]
            facts = {"at": And(ULT(wide(w.from_) - 8, s["at"]), ULE(s["at"], wide(w.to)))}
            facts |= {"costs now": And(is_small(s["base"], at(s), 10240), *relative), "len": is_within(s, at(s))}
            return facts | costs(s, at(s)) | self.lens(s, at(s))

        def ready(s):
            skips = And(s["isInside"] == 1, w.get(s, "longest", at(s) - 16) == w.get(s, "longest", at(s)))
            return {"matches": both(prepared(s, at(s), s["isInside"] == 1), prepared(s, at(s) - 8, skips))}

        def inside(s):
            first = at(s) + 1 - resized(s["i"])
            len_ = w.get(s, "lens", first)
            facts = {"i": ULE(s["i"] - 1, 8), "len": And(ULE(len_ - 24, 258 - 24), ULE(wide(first + len_), s["stop"]))}
            return facts | {"has": w.has(s, "lens", first)} | costs(s, first) | self.lens(s, first)

        def outside(s):
            left = If(s["isInside"] == 1, 0, s["i"])
            facts = {"i": And(ULE(s["i"], 8), s["at"] == s["began"] - 8 + left)}
            return facts | {"long": Implies(s["isInside"] == 1, UGE(w.get(s, "lens", at(s)), 24))} | path(s)

        def chosen(s):
            len_, stop = s["len"], resized(LShR(w.get(s, "longest", at(s)), 32))
            facts = {
                "len": Or(ULE(len_ - 3, 15), And(ULE(len_ - 19, 258 - 19), ULE(at(s) + len_, stop), ULE(stop, w.end)))
            }
            least_ = signed(s["base"]) + signed(s["withMatch"])
            return facts | {"cost": least_ >= -resized(0x23000000 + (8704 - at(s) << 14), 34)}

        moving = ["low", "high", "cost", "later", "base", "relative"]
        return [
            Loop("i < 256; i++)", pricing, up("i")),
            Loop(
                "at >= to; at--",
                ending,
                lambda s: s["at"],
                defined=["sum", "shortLengths", "distances"],
                forget={"shortLengths": 2, "distances": 1},
            ),
            Loop(
                "at > from;)",
                lambda s: path(s) | prepared(s, at(s), is_inside(s, at(s))),
                lambda s: s["at"],
                defined=moving,
                note=lambda s: {"began": s["at"]},
            ),
            Note("const auto some = ", lemmas=lambda s: {"symbols": Not(formula(s.value("symbols").poison))}),
            Cut("if (isInside) {", ready, defined=["isInside"]),
            Loop("i <= group; i++)", inside, up("i"), defined=["relative"]),
            Loop("i-- > 0 && !isInside;", outside, lambda s: s["i"], defined=moving),
            Cut(
                "high = hn::CombineShiftRightLanes<7>",
                chosen,
                forget={"len": 4, "withMatch": 4},
                defined=["len", "withMatch"],
            ),
        ]


class ParseThoroughly(Link):
    writes = [*WithTable.writes, *Step.members, *LADDER, "links", "tokens", "alive", "price"]
    sets = ["ready", *(f"parsed.{it}" for it in "tokens position runDistance isLinked didLinksPay".split())]
    notes = "prices guessed before none latest".split()

    def __init__(self, world, function):
        super().__init__(world, function)
        self.options = {"variables": {it: world.parts[it].region for it in self.notes}}

    def pre(self, s, a):
        w = self.w
        facts = {"some": And(ULT(w.from_, w.to), a.tokens == 0, w.batch["finder"] == 5, ULE(a.parsed.didLinksPay, 1))}
        return facts | self.linked(s, 0, w.linked, w.has_links) | w.all_(s, "candidates", number(64), w.is_own)

    def post(self, s, a, new, result):
        w, is_linked = self.w, new.parsed.isLinked
        facts = {"flags": And(ULE(is_linked | new.parsed.didLinksPay, 1), Implies(is_linked == 1, w.has_links))}
        return facts | PutTokens.post(self, s, a, new, 0) | self.linked(s, w.len, w.linked + w.len, is_linked == 1)

    def cuts(self, a):
        w, notes, path = self.w, NoteMatches(self.w, self.function), FindPath(self.w, self.function)
        tables, i = resized(w.batch["tableCount"]), lambda s: resized(s["i"])

        def sifted(s, done):
            more = If(And(UGE(tables, 2), UGT(done + 2, tables)), w.len, 0)
            news = (notes.sifted(s, it, And(ULT(it, done), notes.has_block())) for it in range(7))
            return reduce(or_, news, self.linked(s, more, w.linked + more, w.has_links))

        def sifting(s):
            anchors = [w.parts[it].region.anchor + w.parts[it].start for it in ("candidates", "longer")]
            facts = {
                "i": And(
                    ULE(s["i"], wide(tables)),
                    s["found"] == select(i(s) & 1, anchors),
                    s["longer"] == select(~i(s) & 1, anchors),
                )
            }
            for parity, name in enumerate(["longer", "candidates"]):
                found = notes.found(s, name, If(i(s) & 1 == parity, w.hashed + 128, 0))
                facts[name] = both(found, w.all_(s, name, number(64), w.is_own))
            return facts | sifted(s, i(s))

        def swapped(s):
            """The same addresses, with their regions."""
            for name, part in zip(["found", "longer"], ["candidates", "longer", "candidates"][s["i"].as_long() % 2 :]):
                part = w.parts[part]
                s.set_slot(s.slot(name), s.point(Pointer(part.region, part.start, part.start)).bytes)
            return {}

        def noting(s):
            facts = {"at": And(s["at"] == wide(s["ready"]), ULE(w.from_, s["ready"]), s["ready"] - w.from_ & 127 == 0)}
            return facts | notes.rows(s, s["ready"])

        def passing(s):
            flags = s.load(s.point(s.moved(s.pointer(s["parsed"]), 17)), 1, 1)
            facts = {"pass": And(ULE(s["pass"], 255), path.are_counts(s["known"]), ULE(flags.term, 1))}
            return facts | path.post(s, a, a, 0)

        counting = lambda s: {"at": And(self.small(s, "at'"), UGE(s["at'"], 64))}
        guessing = lambda s: {"i": self.small(s, "i'")} | path.low(s, "guessed", is_set=False)
        return [
            Loop(
                "std::swap(found, longer)",
                sifting,
                up("i"),
                lambda s: [s["i"] == it for it in range(8)],
                keeps_cases=True,
                note=swapped,
            ),
            Cut(
                "for (size_t at = reach.from; at < to; at += atOnce)",
                lambda s: sifted(s, tables),
                note=lambda s: {"ready": w.from_},
                joins_cases=True,
            ),
            Loop("at += atOnce)", noting, up("at")),
            Loop("at < to; at++)", counting, up("at'")),
            Loop("i < 320; i++)", lambda s: {"i": ULE(s["i"], 320)}, up("i"), defined=["sum"]),
            Loop("i < 256; i++)", guessing, up("i'")),
            Cut("size_t pass = 1;", lambda s: path.low(s) | path.lens(s, If(w.has_known, w.from_, w.to))),
            Loop("const bool isGood =", passing, up("pass")),
        ]


class Parse(ParseThoroughly):
    notes = ()
    writes, sets = [*ParseThoroughly.writes, *Walk.writes], [*ParseThoroughly.sets, "parsed.candidates"]

    def __init__(self, world, function):
        super().__init__(world, function)
        self.options = {"variables": {"segments": world.parts["firsts"].region}}

    def pre(self, s, a):
        w, finder = self.w, self.w.batch["finder"]
        facts = {"finder": And(ULE(finder, 5), Implies(ULT(finder - 2, 3), w.has_table(0)), a.tokens == 0)}
        return facts | self.linked(s, 0, w.linked, w.has_links)

    def cuts(self, a):
        w, finder = self.w, self.w.batch["finder"]
        none = lambda s: w.all_(s, "candidates", If(ULT(finder - 3, 2), 0, number(64)), lambda _, it: it == NONE)

        def hashing(s):
            holds = lambda at, it: If(UGT(s["i"], s["last"]), w.is_last(at, it), w.is_own(at, it))
            return {"i": ULE(s["i"], s["last"] + 1)} | w.all_(s, "candidates", If(s["i"] == 0, 64, w.hashed), holds)

        def found(s):
            facts = w.all_(s, "candidates", If(ULT(finder - 1, 2), w.hashed, 0), w.is_last)
            return facts | {
                "candidates": both(facts, w.all_(s, "candidates", If(finder == 5, number(64), 0), w.is_own))
            }

        def any_segment(s):
            for it in Walk(w, self.function).segments(s, resized(s["i'"])).values():
                s.assume(isinstance(it, ForAll) or it)
            return {}

        return [
            Cut("if (batch.finder == Runs)", none, cases=lambda s: [finder == it for it in range(6)], keeps_cases=True),
            Loop("i <= last; i++)", hashing, up("i"), lambda s: [s["i"] == it for it in range(8)]),
            Cut("const ptrdiff_t zero =", found),
            Loop(
                "i < segments.count; i++)",
                lambda s: {"i": self.small(s, "i'")},
                up("i'"),
                note=any_segment,
                defined=["steps"],
            ),
        ]


STEPS = {
    EndOfMatch: 1,
    Scaled: 1,
    FindRuns: 1,
    Hash: 5,
    HashSome: 2,
    BeforeLongMatch: 1,
    TakeFirst: 2,
    PutPieces: 1,
    PutTokens: 1,
}
STEPS |= {Thin: 1, Measure: 1, TakeUseful: 1, PutTaken: 1, Fold: 1, Walk: 1, Link: 1, Merge: 1, Choose: 1, Extend: 1}
STEPS |= dict.fromkeys([Sift, Spread, NoteMatches, FollowPath, Count, SetPrices, FindPath, ParseThoroughly, Parse], 1)


def lower_half_up(s, it, arguments):
    assert it.detail.value[0] == "vperm2i128 $$8, $1, $1, $0"
    return Value.zero(16) + arguments[0][:16]


def fill_n(s, it, arguments):
    first, count, value = arguments
    part, start = s.pointer(first.term).part, s.pointer(first.term)
    size, cell = wide(count.term) * part.cell_size, Value.of(resized(s.load(value, 4, 4).term, 8 * part.cell_size))
    s.require("the count is small", And(Not(formula(count.poison)), ULT(count.term, 1 << 16)))
    s.locate(first, size, part.cell_size, True)
    s.memory[part] = Written(s.content(part), part.index(start.offset), resized(size, BITS), lambda _: cell)
    return s.point(s.moved(start, size, 1))


def steps(world, module, namespace):
    """By symbol."""
    for step, count in STEPS.items():
        name = vars(step).get("symbol", step.__name__)
        name = f"{len(name)}{name}"
        found = sorted(filter(re.compile(rf"_ZN3bun7deflate\d+{namespace}L?{name}[IE]").match, module.bodies))
        assert len(found) == count
        yield from ((it, step(world, module.function(it))) for it in found)


def kernel(arch, namespace, kind, instance):
    all_modules = modules(f"{arch}-checks-on")
    all_ = dict(steps(Memory(all_modules[1], kind.members), all_modules[1], namespace))
    name, step = [it for it in all_.items() if type(it[1]) is kind][instance]
    contracts = {name: it.call for name, it in takewhile(lambda it: it[1] is not step, all_.items())}
    contracts |= {it: step.make_code for it in all_modules[1].bodies if "L8MakeCodeE" in it and kind is SetPrices}
    contracts |= {it: fill_n for it in all_modules[1].bodies if re.match("_ZSt6fill_nIP[tjm][im][ijm]E", it)}
    options = dict(contracts=contracts | {"asm Carry": lower_half_up}, masks_hide=True) | step.options
    return highway.kernel(all_modules, name, *step.specification({}), **options)


def wrapper(arch, namespace, best, has_links):
    rust, module = all_modules = modules(f"{arch}-checks-on")
    w, input_, tokens = Memory(module, Parse.members), highway.bytes_("bytes"), highway.Vec("tokens", 4)
    [(symbol, parse)] = [it for it in steps(w, module, namespace) if type(it[1]) is Parse]
    batch, links = (Struct(it, rust.layout(f"deflate::{it}"), is_writable=it == "Links") for it in ("Batch", "Links"))
    (count, capacity, *lens), ring = (
        BitVecs("count capacity " + " ".join(f"len{it}" for it in range(7)), 64),
        w.parts["links"],
    )
    spare = {a: Region(f"spare {a}", Partial(0, b << 10, 0)).parts[0] for a, b in [("scratch", 164), ("ladder", 824)]}
    entries = [highway.noise(f"entries{a}", 4 * b, 4, True) for a, b in enumerate(lens)]
    size, align, fields = rust.layout("deflate::Table")
    tables = Struct(
        "tables", (7 * size, align, {f"{a}{it}": (size * it + b, c) for it in range(7) for a, (b, c) in fields.items()})
    )
    tables.region.high, check = size * count, tables.check
    tables.check = lambda s, at, size, _: check(s, at, size, _) or s.require(
        "it is a table", tables.region.holds(at, size)
    )
    Region("tokens", tokens.part, align=4)
    ring.region.high, costs, has_known = (
        2 * capacity,
        Struct("Costs", rust.layout("deflate::Costs"), is_writable=True),
        Bool("known?"),
    )
    vec = lambda capacity, part, len_: Concat(len_, part.region.anchor, capacity)

    mask = resized((1 << least(63 - zeros_in_front(bits_of(capacity - 8)[::-1]), wide(number(15)))) - 1)

    def invariant(s):
        """Of `Links`."""
        end, len_ = s.field(links, "end"), s.field(links, "len")
        facts = {
            "ring": simplify(s.field(links, "ring") == vec(capacity, ring, wide(number(0)))),
            "flag": ULE(s.field(links, "did_pay"), 1),
        }
        facts["len"] = Or(len_ == 0, And(UGE(capacity, 24), ULE(len_, mask - 8)))
        is_in = lambda it: And(ULE(it, mask), ULT(resized(resized(end - 1 - it & mask, 16)), len_))
        return (facts | w.all_(s, "links", is_in) if has_links else {}) | tokens.invariant(s)

    def call(s, it, values):
        """With what the variables of the world are here."""
        raw = {a: s.load(b, c, 1) for a, b, c in parse.fields(s, "batch", values[0].term)}
        s.require("the batch is defined", Not(formula(Value.join(raw.values()).poison)))
        b = SimpleNamespace(**{name: it.term for name, it in raw.items()})
        start, free = b.hashFrom - 64, [
            (it, vars(b)[name]) for name, it in w.batch.items() if is_const(it) and not is_bv_value(it)
        ]
        free += [
            (w.history, start - 64),
            (w.len, b.hashTo - b.hashFrom),
            (w.from_, vars(b)["from"] - start),
            (w.to, b.to - start),
        ]
        free += [(w.end, b.end - start), (w.stamp, b.stamp + start), (w.link_mask.arg(0), resized(b.linkMask, 15))]
        free += [(w.linked, b.hashFrom - b.linkedFrom), (w.has_links, b.links != 0), (w.has_known, b.known != 0)]
        put = lambda it: substitute(it if is_expr(it) else wide(number(it)), free)
        here = lambda facts: {
            a: ForAll(b.part, lambda at, b=b: put(b.holds(at))) if isinstance(b, ForAll) else put(b)
            for a, b in facts.items()
        }
        s.require(
            "the numbers are these", And([put(it) == vars(b)[name] for name, it in w.batch.items() if it.size() != 64])
        )
        a, (end, len_), linked = SimpleNamespace(tokens=number(0)), BitVecs("Links.end Links.len", 32), put(w.linked)
        again = end - b.stamp - b.hashFrom
        is_kept = Or(linked == 0, And(ULE(again, len_), ULE(linked + again, len_)))
        for it in (b.links != 0, b.linkMask == mask, mask & mask + 1 == 0, ULE(linked, len_), is_kept) * has_links:
            s.establish("lemma", it)
        s.run.require_all(s, "precondition", lambda s: here(w.facts(a)))
        cases = [b.linkMask == (1 << it) - 1 for it in range(16)]
        s.require("one of the cases", Or(cases))
        for case, it in ((s.copy(), it) for it in cases):
            case.assume(it)
            s.run.require_all(case, "precondition", lambda s: here(parse.pre(s, a)))
        always, is_thorough = BoolVal(True), b.finder == 5
        places = [(always, b.bytes + wide(start), "input", input_), (always, values[2].term, "tokens", tokens.part)]
        places += [
            (always, values[1].term, "candidates", spare["scratch"]),
            (is_thorough, b.ladder, "near", spare["ladder"]),
        ]
        places += [(put(w.has_table(it)), vars(b)[f"table{it}"], f"table{it}", entries[it]) for it in range(7)]
        places += [
            (is_thorough, b.pricePerByte, "price", w.parts["price"]),
            (b.known != 0, b.known, "known", w.parts["known"]),
        ]
        for holds, address, name, real in places:
            low, high, align = (getattr(w.parts[name].region, it) for it in ("low", "high", "align"))
            is_in = real.region.holds(s.offset(address, real) + put(low), put(high) - put(low))
            s.require(f"{name} is there", Implies(holds, And(is_in, address & align - 1 == 0)))
        s.require("tokens are added", s.offset(values[2].term, tokens.part) == 0)
        is_ring = And(b.links == ring.region.anchor, ULE(wide(b.linkMask) + 9, capacity))
        s.require("links are there", is_ring if has_links else b.links == 0)
        parsed = {}
        for name, address, size in parse.fields(s, "parsed", values[3].term):
            s.store(address, Value.of(parsed.setdefault(name, s.fresh(name, 8 * size))), 1)
        new = SimpleNamespace(parsed=SimpleNamespace(**{name: resized(it) for name, it in parsed.items()}))
        w.parts["tokens"], own = tokens.part, w.parts["tokens"]
        s.memory |= {it: Unknown(str(s.fresh(it.name, 1)), None) for it in (ring, tokens.part)}
        s.run.assume_all(s, lambda s: here(parse.post(s, a, new, 0)))
        w.parts["tokens"] = own

    place = module.layout("deflate::Batch")[2]["tables"][0]

    def raw_tables(s):
        words, is_table = s.value("raw")[place : place + 112].lanes(8), lambda it: ULT(it, s.lanes("tables'", 8)[1])
        is_fine = lambda a, b, it: And(a == it.region.anchor, 4 * wide(resized(b)) < it.stop, ULT(LShR(b, 32) - 3, 22))
        facts = {at: Implies(is_table(at), is_fine(*it)) for at, it in enumerate(zip(words[::2], words[1::2], entries))}
        return facts | {"defined": Not(formula(s.value("raw")[place : place + 112].poison))}

    def enter(s):
        s.set_field(tokens.struct, "start", s.point(Pointer(tokens.part.region, tokens.part.start, 0)).term)
        s.set_field(batch, "bytes", Concat(input_.stop, input_.region.anchor))
        s.set_field(links, "ring", vec(capacity, ring, wide(number(0))))
        for at, it in enumerate(entries):
            s.set_field(tables, f"entries{at}", vec(BitVec(f"capacity{at}", 64), it, lens[at]))
        maybe = lambda holds, part: simplify(If(holds == True, part.region.anchor, 0))
        finder, passes, depth = BitVecs("finder passes depth", 8)
        thorough = [maybe(has_known, w.parts["known"]), w.parts["price"], passes, spare["ladder"]]
        s.call(
            batch,
            finder,
            tables,
            count,
            *thorough,
            maybe(has_links, links),
            depth,
            costs,
            spare["scratch"],
            tokens.struct,
        )
        flags = [ULE(s.field(batch, a), 1) for a, (_, b) in batch.fields.items() if b == 1]
        flags += [it.region.position() for it in parts]
        return {"sizes": And(*flags, *(ULT(it, 1 << 50) for it in [count, capacity, *lens]))} | invariant(
            s.copy(is_frozen=True)
        )

    parts = [batch, links, tables, input_, costs, ring, tokens.struct, tokens.part, w.parts["known"], w.parts["price"]]
    parts += [*entries, *spare.values()]
    cuts = [
        Cut("= &mut links {", raw_tables, forget={"raw": [range(place, place + 112, 8)]}),
        Cut("let scratch = aligned("),
    ]
    dead = [] if has_links else ["links", "mask", ".filter(", "raw.linked_from"]
    return highway.kernel(all_modules, "parse", parts, enter, cuts, invariant, best, {symbol: call}, dead)


def functions():
    for (_, arch, best), namespace in zip(highway.TARGETS, ["N_AVX2", "N_SSSE3", "N_NEON_WITHOUT_AES"]):
        yield from ((f"parse/{it}/{namespace}", partial(wrapper, arch, namespace, best, it)) for it in (1, 0))
        for step, count in STEPS.items():
            for it in range(count * (step is not Count)):
                yield f"{step.__name__}/{it}/{namespace}", partial(kernel, arch, namespace, step, it)


def replayed(seed):
    rng = Random(seed)
    words = [rng.randbytes(rng.choice([3, 5, 9, 14, 40, 70])) for _ in range(9)] + [b"ab" * 150, b"a" * 40]
    text = b"".join(
        rng.choices(words, [9] * 9 + [1, 3])[0] + rng.randbytes(rng.choice([0, 0, 1, 2, 25])) for _ in range(300)
    )
    known = pack("<320H", *(rng.randrange(99) for _ in range(320)))
    return (
        bytes((824 + 164 + 2 << 10) + 1600 + 2064)
        + known
        + bytes([1 + seed % 5, [3, 6, 12][seed % 3], seed % 4, 1 + seed % 2])
        + text[:1028]
    )


def replays():
    for arch in ("x64-checks-on", "arm64-checks-on"):
        options = dict(contracts={"asm Carry": lower_half_up}, masks_hide=True)
        yield f"replay/{arch}", lambda it=arch: highway.kernel(
            modules(it), "replay_parse", [], None, [], None, **options
        ), replayed
