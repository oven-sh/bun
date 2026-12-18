"""Writing sequences, and the parsers that are not optimal. Places count from the origin of the chunk."""

from types import SimpleNamespace

from z3 import And, BitVec, Concat, Extract, If, Implies, LShR, Not, Or, ULE, ULT

from prover.ir.engine import Cut, Loop, Note, NthLoop
from prover.ir.memory import Pointer, Region, clauses
from prover.ir.staged import resized
from prover.values import Value, formula, select

from .tables import INDEXING, TRAILING, advancing, bit, hopping, is_trail, steps
from .world import BEHIND, SPAN, Ref, Step, cells, down, least, most, number, order, signed, up, wide

NONE, NEVER, TOP = 4095, 1 << 30, 2500
WRITING = ["r.found", "r.room", r"r.repeat\d", "writer.anchor", "writer.hops"]
WRITING += ["own.(misses|sequences|literals|shortest)"]
larger = lambda a, b: If(a < b, b, a)
rising = lambda *it: And([number(a) <= b for a, b in zip(it, it[1:])])


class Write(Step):
    """Nothing else adds sequences, so they are always initialized so far."""

    symbol, refs, sets, writes = "6Writer5WriteEmPK", {"this": "writer"}, WRITING, dict.fromkeys(["out", "counts"])
    arrays = dict.fromkeys(["starts", "ends", "distances"], (4, lambda a: (0, a.count)))

    def specification(self):
        """It sees the room that is left."""
        w = self.w
        w.parts["found"] = Region("found", cells(12 * 896, 4, 0, None), align=4).parts[0]
        self.owns = self.sets
        w.room, self.writes = BitVec("r.room", 64), self.writes | {"found": lambda a: (0, 3 * w.room)}
        return super().specification()

    def given(self, s, name, size):
        return (
            s.point(Pointer(self.w.parts["found"].region, 0, 0))
            if name == "r.found"
            else Step.given(self, s, name, size)
        )

    def end(self, s, a, count):
        return If(count == 0, a.writer.anchor - a.origin, self.w.get(s, a.ends, count - 1, signed))

    def pre(self, s, a):
        w, anchor = self.w, a.writer.anchor - a.origin

        def holds(it, end):
            is_long = w.has(s, a.starts, it, lambda start: larger(start, self.end(s, a, it)) + 3 <= end, signed)
            return And(
                is_long, rising(anchor, end, w.end - a.origin), w.has(s, a.distances, it, lambda it: ULT(it, 1 << 31))
            )

        facts = {"small": And(ULE(a.count, 896), ULE(a.stride, 8), order(w.start, a.origin + BEHIND, w.end + BEHIND))}
        return facts | w.all_(s, a.ends, 0, a.count, holds, signed, others=[a.starts, a.distances])

    def post(self, s, a, result):
        return {"end": a.writer.now(s).anchor == a.origin + self.end(s, a, a.count)}

    def proved(self, s, a, result):
        return self.post(s, a, result) | self.w.all_(s, "found", 0, 3 * (self.w.room - self.w.field(s, "r.room")))

    def cuts(self, a):
        w, out = self.w, lambda s: (s.pointer(s["out"]).part, 0)

        def writing(s):
            def holds(it):
                literals, base, value = (w.get(s, out(s), it + it + it + at) for at in range(3))
                return And(literals + base + 3 == self.end(s, a, it + 1) - self.end(s, a, it), value != 0)

            facts = {"i": And(ULE(s["i"], a.count), signed(s["end"]) == self.end(s, a, s["i"]))}
            facts["recent"] = If(
                s["i"] == 0, wide(s.lanes("0", 4)[0]) == w.field(a.old, "r.repeat0"), s.lanes("0", 4)[0] >= 0
            )
            facts["end"] = rising(a.writer.anchor - a.origin, signed(s["end"]), w.end - a.origin)
            return (
                facts
                | w.all_(s, out(s), 0, 3 * s["i"])
                | w.all_(s, "marks", 0, s["i"], lambda it, mark: Or(mark != mark, holds(it)))
            )

        counting = lambda s: {"i": ULT(s["i"], 1024), "hops": a.writer.now(s).is_defined}
        touch = lambda s: w.touch("marks", down("i"))(s) | w.touch(a.ends, lambda s: s["i"] - 1)(s)
        is_in = lambda s: {"from": s.offset("from", w.parts["input"]) == a.origin + self.end(s, a, s["i"])}
        return [
            Cut("const auto out =", cases=lambda s: [s["kept"] == 0, s["kept"] != 0], keeps_cases=True),
            Loop("i < count; i++)", writing, up("i"), defined=["end", "unmatched", "0"]),
            Loop("i += stride)", counting, up("i"), lemmas=touch),
            Note("for (uint32_t j = 0; j < 3; j++)", lemmas=is_in),
            Loop("j < most; j++)", variant=up("j"), defined=["most"]),
        ]


class WriteOne(Write):
    symbol, arrays, specification, given, proved = "6Writer5WriteEmii", {}, Step.specification, Step.given, Step.proved
    options = {"variables": dict.fromkeys(["zero", "len.addr", "distance.addr"], lambda: [cells(4, 4)])}

    def pre(self, s, a):
        is_in = And(order(a.writer.anchor, a.start, self.w.end), order(3, a.len, self.w.end - a.start))
        return {"match": And(is_in, ULT(a.distance, 1 << 31))}

    def post(self, s, a, result):
        return {"end": a.writer.now(s).anchor == a.start + a.len}

    def cuts(self, a):
        return []


class BitsFor(Step):
    symbol, arrays, writes = "7BitsForE", {"bits": (4, lambda a: (0, 384))}, {"bits": None, "counts": None}

    def pre(self, s, a):
        return {"at": ULE(a.at, self.w.end)}

    def done(self, s, a, count):
        w = self.w
        return w.all_(s, a.bits, 0, count, lambda _, it: ULE(it, 6400)) | w.all_(
            s, "counts", 0, count, lambda _, it: ULE(it, 1 << 16)
        )

    def post(self, s, a, result):
        return self.done(s, a, 384)

    def cuts(self, a):
        first = lambda s: s.offset("counts", self.w.parts["counts"]).as_long() // 4
        within = lambda s: {"i": steps(s["i"], 8, number({0: 256, 256: 40, 296: 56, 352: 32}[first(s)]))}
        adding = lambda s: within(s) | {
            "sums": And([ULE(wide(it), s["i"] << 13) for it in s.lanes("sums", 4) + s.lanes("seen", 4)])
        }
        all_ = lambda s: {"all": And([ULE(it, 128 * 256 + 6400) for it in s.lanes("all", 4)])}
        code = lambda *range_: lambda s: {"code": order(range_[0], wide(s["code"]), range_[1])} | self.post(s, a, 0)
        return [
            Loop("i < N; i += 8)", adding, up("i"), forget={"sums": 4, "seen": 4}),
            NthLoop(
                "i < N; i += 8)",
                lambda s: within(s) | all_(s) | self.done(s, a, first(s) + s["i"]),
                up("i"),
                forget={"all": 4},
            ),
            Loop(
                "code <= last;", lambda s: code(1, 32)(s) | {"last": ULE(s["last"], 31)}, up("code"), forget={"last": 4}
            ),
            Loop("code-- > 1;", code(1, 15), down("code")),
            Loop("code -= 8)", lambda s: code(0, 40)(s) | {"step": s["code"] & 7 == 0}, down("code")),
        ]


class Searching(Step):
    """`writer` is a variable."""

    indexes = True
    sets = [*WRITING[:3], r"own.((log|used|is_open)\d+|len0|next|term|misses|sequences|literals|shortest|saved)"]
    sets += ["own.(followed|reached|trust)"]

    def pre(self, s, a):
        return {"nothing yet": self.w.written(s) == 0}

    def always(self, s):
        facts = {"anchor": order(self.w.start, self.anchor(s), self.w.end), "writer": self.ref(s, "writer").is_defined}
        return self.w.facts(s, True) | facts

    def ref(self, s, name):
        return Ref(s, s.address_of(name), self.layout(name)[2])

    def anchor(self, s):
        return self.ref(s, "writer").anchor

    def trail(self, s):
        return is_trail(self.w, self.ref(s, "trail"))

    def given(self, s, name, size):
        return Write.given(self, s, name, size)


class Resume(Step):
    refs, sets = {"trail": "Trail"}, ["writer.hops", *TRAILING]

    def pre(self, s, a):
        return is_trail(self.w, a.trail)

    def post(self, s, a, result):
        return is_trail(self.w, a.trail.now(s))

    def cuts(self, a):
        return [Loop("steps--)", lambda s: self.post(s, a, None), down("steps"), defined=["steps"])]


class SearchBriefly(Searching):
    writes = Write.writes

    def cuts(self, a):
        def best(s):
            len_, distance = s.lanes("best", 8)
            is_match = And(order(4, len_, self.w.end - s["at"]), self.w.reaches(distance, s["at"]))
            return {"best": And(ULE(3, len_), Or(distance == 0, is_match))}

        lines = "if (r.attached) {", "if (at - writer.anchor < 2)", "if (best.distance) {"
        return [Loop("at < end; at++)", self.always, up("at")), *(Cut(it, best, forget={"best": 8}) for it in lines)]


class Recall(Step):
    sets, writes, indexes = WRITING, Write.writes | INDEXING, True

    def cuts(self, a):
        w, at = self.w, lambda s, it: s.offset(it, self.w.parts["found"])

        def best(s, shortest=200):
            len_, distance = s.lanes("best", 8)
            is_match = And(ULE(len_, w.end - s["at"]), w.reaches(distance, s["at"]))
            return {"best": And(order(shortest, len_, 1 << 32), Or(distance == 0, is_match))}

        def back(s):
            left = [at(s, "it") == at(s, "last") + 12 * it for it in range(33)]
            return {
                "it": And(order(at(s, "last"), at(s, "it"), w.written(s)), at(s, "last") & 3 == 0, Or(left))
            } | best(s)

        return [
            Loop(
                "r.found != writer.first", lambda s: self.ensures(s, a, 0, self.post), lambda s: ~a.writer.now(s).anchor
            ),
            Cut("return len;", lambda s: {"len": ULE(s["len"], w.end - s["at"])}, forget={"len": 8}),
            Loop("it-- != last;", back, lambda s: at(s, "it"), forget={"best": 8, "last": 8}),
            Cut("FirstSlot(r, ladder, at);", best, forget={"best": 8}),
            Cut("if (!best.distance ||", lambda s: best(s, 192), forget={"best": 8}),
        ]


PRICES = dict.fromkeys("match_len offset literal first_literal literals mostly_repeats is_exact".split())


class DeriveRoughly(BitsFor):
    arrays, writes, options = {}, PRICES | {"counts": None}, {"variables": {"bits": lambda: [cells(1536, 4)]}}

    def literals(self, s, count, applies=True):
        return self.w.all_(
            s, "literals", 0, count, lambda _, it: And(it & 8191 == 0, ULE(it, 46 << 13)), applies=applies
        )

    def priced(self, s, applies=True):
        w = self.w
        facts = [w.has(s, it, 0, lambda it: ULE(it, 1)) for it in ("mostly_repeats", "is_exact")]
        facts += [
            w.has(s, "literal", 0, lambda it: order(16, it, 160)),
            w.has(s, "first_literal", 0, lambda it: it & 8191 == 0),
        ]
        tables = w.all_(s, "match_len", 0, 32, applies=applies) | w.all_(s, "offset", 0, 32, applies=applies)
        return (
            {"prices": Implies(applies, And(facts))}
            | tables
            | self.literals(s, 256, And(applies, w.get(s, "is_exact") == 1))
        )

    def post(self, s, a, result):
        return self.priced(s) | {"exact": Implies(self.w.parser == 3, self.w.get(s, "is_exact") == 1)}

    def cuts(self, a):
        w, adding = self.w, lambda s: {"i": And(ULE(s["i"], 256), order(1, wide(s["total"]), 1 + (s["i"] << 16)))}
        tables = (
            lambda s: {"i": ULE(s["i"], 32)}
            | w.all_(s, "match_len", 0, wide(s["i"]))
            | w.all_(s, "offset", 0, wide(s["i"]))
        )
        fitting = lambda s: {"n": And(order(1, s["code"], 25), order(s["code"] - 1, s["n"], s["code"] << 17))}
        return [
            Loop("i < 256; i++)", adding, up("i"), defined=["sum", "total"]),
            Loop("i < 32; i++)", tables, up("i")),
            Loop("code < 25;", fitting, up("code"), defined="n x y xx xy".split()),
            Cut("l.literal = std::clamp(", forget={"slope": 4, "base": 4}, defined=["slope", "base"]),
            NthLoop("i < 256; i++)", lambda s: {"i": ULE(s["i"], 256)} | self.literals(s, s["i"]), up("i")),
        ]


class Probe(Step):
    sets, writes = ["own.(term|sequences)"], {"slots": None}

    def pre(self, s, a):
        return {"at": And(ULE(a.at, self.w.end), self.w.has(s, "literal"))}

    def cuts(self, a):
        probing = lambda s: {"i": ULE(s["i"], a.at)} | self.w.all_(s, "slots", 0, 1024)
        return [Loop("i + 8 <= at;", probing, up("i"), defined=["hits"])]


LINKS = "starts ends distances same repeat_ends".split()


class Link(Step):
    writes = dict.fromkeys([*LINKS, "tags", *(f"found_{it}" for it in LINKS[:4])])
    small = ["floor", "from", "to"]
    blank = "c.far_count c.best c.second c.third".split()
    options = {"variables": {"lanes": lambda: [cells(128, 16)], "ends": lambda: [cells(32, 4)]}}

    def valid(self, s, from_, to, floor=0):
        holds = lambda it: And(ULE(floor, it), self.w.has(s, "first", it, lambda it: ULT(it, 1 << 31)))
        facts = self.w.each(
            s, "first", lambda it: Implies(And(ULE(from_, it), ULT(it, to), bit(self.w, s, "valid", it)), holds(it))
        )
        return facts | self.w.all_(s, "valid", LShR(from_, 3), LShR(to + 7, 3))

    def range_(self, a):
        return And(order(64, a.floor, a.to, 2048 + BEHIND), order(a.c.origin + a.floor, a.c.origin + a.to, self.w.end))

    def pre(self, s, a):
        facts = {
            "range": And(self.range_(a), order(a.floor, a.from_, a.to), ULE(200, a.from_), ULE(a.to - a.from_, 2144))
        }
        return (
            facts | {"older": (self.w.older_len != 0) == (self.flags[0] == 1)} | self.valid(s, number(0), a.to, a.floor)
        )

    def links(self, s, a, count, floor, ceiling, pads=0):
        w, end_ = self.w, self.w.end - a.c.origin

        def holds(it, start):
            end = w.get(s, "ends", it)
            return And(
                w.has(s, "ends", it),
                order(floor, start, end, least(ceiling, end_)),
                w.has(s, "distances", it, lambda it: w.reaches(it, a.c.origin + start)),
                w.has(s, "same", it, lambda it: LShR(it, end_ - end) == 0),
            )

        facts = w.all_(s, "starts", -16, 0, lambda _, it: it == 32767, name=" guard") | w.all_(
            s, "starts", 0, count, holds, others=LINKS[1:4]
        )
        for it in LINKS * bool(pads):
            facts |= w.all_(s, it, count if it == "repeat_ends" else 0, count + pads, name=" pads")
        return {"few": ULE(count, 2208)} | facts

    def post(self, s, a, result):
        return self.links(s, a, result, a.floor, a.to + 64, 16)

    def cuts(self, a):
        w, ends = self.w, lambda s: (s.slot("Link.ends"), 0)
        outs, bases = (lambda s, name=name: list(map(wide, s.lanes(name, 2))) for name in ("outs", "bases"))
        base, full = lambda s, it: select(it, bases(s)), lambda s, it: select(it, bases(s)[1:]) - 8
        top = lambda it: a.to + 8 * it
        slot = lambda s, name: w.place(s, name, "lanes")

        def fields(it):
            at, distance, out = (wide(Extract(at + 31, at, it)) for at in (0, 32, 64))
            return at, distance == 0xFFFFFFFF, out, signed(Extract(111, 96, it)), wide(Extract(127, 112, it))

        def is_lane(s, it):
            _, _, out, limit, share = fields(it)
            is_limit = And(limit >= a.from_, limit + full(s, share) >= top(share))
            return And(ULT(share, 8), is_limit, order(base(s, share), out, select(share, outs(s))))

        def is_aimed(s, it, bound):
            at, is_none, out, _, share = fields(it)
            is_near = And(ULE(a.floor, at), Extract(63, 63, it) == 0)
            is_in = And(ULE(100, at), at <= s["last"], ULT(at + If(is_none, number(1), 0), bound), Or(is_none, is_near))
            return And(
                is_lane(s, it), is_in, ULT(out, full(s, share)), ULE(out + at + If(is_none, number(2), 1), top(share))
            )

        def has_stepped(s, it):
            at, _, out, _, share = fields(it)
            return And(is_lane(s, it), ULT(at, s["bound"]), at <= s["last"] + 1, ULE(out + at, top(share)))

        def found(s, shares):
            def holds(it):
                start, end = larger(w.get(s, "found_starts", it, signed), a.floor), w.get(s, "found_ends", it)
                return And(
                    *(w.has(s, f"found_{name}", it) for name in LINKS[:4]),
                    order(start, end, s["ceiling"]),
                    w.reaches(w.get(s, "found_distances", it), a.c.origin + start),
                    Or(w.get(s, "found_same", it) == 0, And(end <= s["last"], ULT(end, a.to))),
                )

            ranges = list(zip(bases(s), outs(s), bases(s)[1:]))
            is_in = lambda it: Or([And(ULE(b, it), ULT(it, c)) for b, c, _ in ranges])
            facts = {"outs": And([order(b, c, d - 8) for b, c, d in ranges])}
            facts |= w.all_(s, ends(s), 0, shares, lambda at, it: order(base(s, at), it, select(at, outs(s))))
            return facts | w.each(s, "found_starts", lambda it: Implies(is_in(it), holds(it)))

        def sharing(s):
            live, is_cell = slot(s, "live")
            facts = {
                "shares": And(order(live, s["shares"], 8), is_cell, s["end"] == top(s["shares"]) - base(s, s["shares"]))
            }
            return facts | found(s, s["shares"]) | w.all_(s, "lanes", 0, live, lambda _, it: is_aimed(s, it, a.to))

        def starting(s):
            def holds(it):
                _, _, out, _, share = fields(it)
                return And(is_lane(s, it), share == s["shares"], ULE(out + s["start"], top(share)))

            return sharing(s) | {"new": And(ULE(s["start"], a.to), w.has(s, "lanes", slot(s, "live")[0], holds))}

        def round_(before, behind):
            def invariant(s):
                (live, is_cell), (lane, is_one) = slot(s, "live"), slot(s, "lane") if before else (number(0), True)
                holds = lambda at, it: If(ULT(at, lane), before(s, it), behind(s, it)) if before else behind(s, it)
                facts = {
                    "live": And(
                        order(lane, live, 8), is_cell, is_one, order(before is None and s["turned"], s["bound"], a.to)
                    )
                }
                return facts | found(s, s["shares"]) | w.all_(s, "lanes", 0, live, holds)

            return invariant

        def stepping(s):
            facts, lane = round_(has_stepped, lambda s, it: is_aimed(s, it, s["bound"]))(s), slot(s, "lane")[0]
            [name], now = [it for it in facts if it.endswith("lanes")], w.cell(s, "lanes", lane)
            others = facts[name].holds
            facts[name].holds = lambda at: Implies(w.number_at(at, 16) != lane, others(at))
            new = Concat(Extract(127, 32, now.term), resized(s["start"]))
            return {
                "start": And(ULT(s["start"], a.to), Not(formula(now.poison)), has_stepped(s, new)),
                "near": Or(
                    a.c.origin + s["at"] + w.older_len < s["distance"],
                    w.reaches(s["distance"], a.c.origin + larger(s["start"], a.floor)),
                ),
            } | facts

        def aimed(s):
            lane, last = w.cell(s, "lanes", slot(s, "lane")[0]), LShR(s["end"] - 1, 3)
            at, is_none, *_ = fields(lane.term)
            w.relate(s, "valid", [LShR(at, 3)], [last - it for it in range(8)])
            facts = {
                "at": order(at + 1, s["end"], at + 58),
                "bit": If(s["valid"] == 0, at + 58 == s["end"], bit(w, s, "valid", at)),
            }
            return facts | {
                "distance": And(
                    Not(formula(lane.poison)),
                    If(s["valid"] == 0, is_none, And(Extract(63, 63, lane.term) == 0, ULE(a.floor, at))),
                )
            }

        def put(s):
            _, _, out, _, share = fields(w.get(s, "lanes", slot(s, "lane")[0]))
            return {
                "outs": Concat([resized(If(share == n, most(b, out + 1), b), 16) for n, b in enumerate(outs(s))][::-1])
            }

        def merged(s, count):
            unsure, is_cell = w.place(s, "unsure", "tags")
            facts = {"unsure": And(ULE(unsure, count), is_cell)} | w.all_(
                s, "tags", 0, unsure, lambda _, it: ULT(it, count)
            )
            return facts | self.links(s, a, count, a.floor, s["ceiling"])

        def merging(s):
            facts = {"number": And(ULE(s["number"], s["shares"]), ULE(s["count"], base(s, s["number"])))}
            return facts | found(s, s["shares"]) | merged(s, s["count"])

        def skipping(s):
            end = w.get(s, ends(s), s["number"])
            facts = {"first": And(ULT(s["number"], s["shares"]), order(base(s, s["number"]), s["first"], end))}
            return facts | merging(s) | w.all_(s, "found_same", end, end + 8, lambda _, it: it == 0)

        def copying(s):
            left = w.get(s, ends(s), s["number"]) - s["first"]
            facts = {"i": And(steps(s["i"], 8, left), *(wide(it) == s["count"] + s["i"] for it in s.lanes("place", 2)))}
            return facts | merged(s, s["count"] + least(s["i"], left))

        def extending(s):
            it, is_cell = w.place(s, "it", "tags")
            return {"it": And(is_cell, ULE(it, w.place(s, "unsure", "tags")[0]))} | self.links(
                s, a, s["count"], a.floor, s["ceiling"], 16
            )

        def sizes(s):
            facts = {"share": And(order(64, s["share"], 268), ULE(a.to - a.from_ + 64, bases(s)[8]), bases(s)[0] == 0)}
            facts["bases"] = And(
                [
                    And(ULE(c, 276 * n), c == b + s["share"] + 8)
                    for n, (b, c) in enumerate(zip(bases(s), bases(s)[1:]), 1)
                ]
            )
            return facts | {
                "ceiling": order(a.to, s["ceiling"], least(a.to + 64, w.end - a.c.origin)),
                "room": Or(s["ceiling"] == a.to + 64, s["ceiling"] == s["last"] + 32),
            }

        begin = lambda s: {"outs": Extract(127, 0, s["bases"]), "bound": a.to, "turned": number(0)}
        divide = lambda s: {"bases": Concat([resized(s["share"] + 8, 16) * it for it in range(8, -1, -1)])}
        again, ghosts = lambda s, it: is_aimed(s, it, s["bound"] - 1), {"outs": 2}
        lanes_left = lambda s: s["live"] - s["lane"]
        return [
            Note("const auto source =", note=divide),
            Cut("Lane* live = lanes;", sizes, forget={"share": 8, "ceiling": 8, "bases": 2}, note=begin),
            Loop("end -= share, shares++", sharing, up("shares"), forget=ghosts, defined=["live"]),
            Loop("while (start > live->limit", starting, down("start"), forget=ghosts, defined=["start"]),
            Note("__builtin_prefetch(source(lane.at", lemmas=aimed),
            Note("l.found_ends[lane.out] =", note=put),
            Note("const size_t out = lane->out++;", note=put),
            Cut(
                "l.found_starts[out] = start;",
                lambda s: {
                    "start": And(
                        ULE(s["start"], s["at"]), w.reaches(s["distance"], a.c.origin + larger(s["start"], a.floor))
                    )
                },
                forget={"start": 8},
            ),
            Loop(
                "while (live != lanes)",
                round_(None, lambda s, it: is_aimed(s, it, s["bound"] - s["turned"])),
                lambda s: s["bound"] - s["turned"],
                forget=ghosts,
                lemmas=w.touch("lanes", lambda s: number(0)),
                note=lambda s: {"bound": s["bound"] - s["turned"], "turned": number(1)},
            ),
            Cut("lane->at = start;", stepping, forget=ghosts | {"start": 8}, defined=["start"]),
            Loop(
                "lane < live; lane++",
                lambda s: round_(has_stepped, lambda s, it: is_aimed(s, it, s["bound"]))(s) | {"some": s["bound"] != 0},
                lanes_left,
                forget=ghosts,
            ),
            NthLoop("lane < live; lane++", round_(again, has_stepped), lanes_left),
            Loop("number < shares;", merging, up("number"), defined=["count", "unsure"]),
            Cut(
                "Store(l.found_same + ends[number]",
                lambda s: {"first": s["first"] == base(s, s["number"])},
                forget={"first": 8},
            ),
            Loop("while (first < ends[number]", skipping, up("first")),
            Loop("i += 8, place += 8", copying, up("i"), forget={"place": 2}, defined=["unsure"]),
            Loop("it != unsure;", extending, lambda s: s["unsure"] - s["it"]),
        ]


class FindLast(Step):
    arrays = dict.fromkeys(["ends", "last"], (2, lambda a: (0, a.count + 16)))
    writes = {"last": None}

    def pre(self, s, a):
        w = self.w
        facts = {"few": ULE(a.count, 2208)} | w.all_(
            s, "starts", -16, a.count + 16, lambda at, it: Or(at >= 0, it == 32767)
        )
        return facts | w.all_(s, a.ends, 0, a.count + 16, lambda at, it: Or(ULE(a.count, at), ULT(it, 32767)))

    def post(self, s, a, result, count=None):
        return self.w.all_(
            s, a.last, 0, a.count if count is None else least(count, a.count), lambda at, it: ULE(it, at)
        )

    def cuts(self, a):
        def finding(s):
            numbers = [signed(b) == s["i"] + a - 8 for a, b in enumerate(s.lanes("number", 2))]
            return {"i": And(steps(s["i"], 16, a.count), *numbers)} | self.post(s, a, 0, s["i"])

        more = lambda s: self.post(s, a, 0, s["i"] + 16)
        return [
            Loop("i += 16, number += 16", finding, up("i"), forget={"number": 2}),
            Loop("more &= more - 1", more, down("more"), forget={"more": 4}, defined=["more"]),
            Loop("while (starts[last[at] - 1]", more, lambda s: self.w.get(s, a.last, s["at"])),
        ]


class Choose(Link, DeriveRoughly):
    """Nothing depends on the prices, but for the last match."""

    small, ignores_tables = ["count", "floor", "to"], True
    writes = dict.fromkeys(
        "rest own_ inside before repeat_starts repeat_ends repeat_price last repeat_last next".split()
    )

    def pre(self, s, a):
        facts = {"range": self.range_(a), "exact": Or(self.flags[0] != 3, self.w.get(s, "is_exact") == 1)}
        return facts | self.priced(s) | Link.post(self, s, a, a.count)

    @property
    def options(self):
        return {"dead": ["sum += l.literals"] * (self.flags[0] != 3)}

    @staticmethod
    def leads(it, count):
        return Or(it & NONE == NONE, ULT(it & NONE, count))

    def repeats(self, s, a, count, ceiling, applies=True):
        w = self.w
        is_end = lambda start: lambda end: order(start, end, least(ceiling, w.end - a.c.origin))
        holds = lambda it, start: And(ULE(w.get(s, "ends", it), start), w.has(s, "repeat_ends", it, is_end(start)))
        return w.all_(s, "repeat_starts", 0, count, holds, applies=applies)

    def chained(self, s, count):
        return self.w.all_(s, "next", 0, count, lambda at, it: self.leads(it, at))

    def post(self, s, a, result):
        facts = {"first": self.leads(result, a.count)} | self.chained(s, a.count)
        return facts | self.repeats(s, a, a.count, a.to + 96, self.flags[0] != 1)

    def cuts(self, a):
        w, dearest = self.w, 0x3C000000
        rest = lambda s, from_, to: w.all_(
            s, "rest", from_, to, lambda _, it: And(it & 8191 == 0, it <= dearest), signed
        )

        def falling(s):
            lanes = [rising(-327680 * (s["at"] + 8), signed(it), dearest) for it in s.lanes("rest", 4)]
            return {"at": And(order(s["even"], s["at"], a.to + 135), *lanes)} | rest(s, s["even"], s["at"])

        def adding(s):
            facts = {"sum": And(s["sum"] & 8191 == 0, ULE(s["sum"], (46 << 13) * (s["even"] - s["at"])))}
            return {"at": order(a.floor, s["at"], s["even"])} | facts | rest(s, s["at"], a.to + 128)

        def preparing(s):
            done = s["i"]
            facts = {
                "i": And(
                    steps(done, 8, a.count + 2), *(wide(b) == done + a for a, b in enumerate(s.lanes("number", 4)))
                )
            }
            facts |= w.all_(s, "own_", 0, done, lambda at, it: it & NONE == at) | w.all_(
                s, "inside", 0, done, lambda _, it: it == NEVER
            )
            if self.flags[0] != 1:
                facts |= self.repeats(s, a, least(done, a.count), a.to + 96) | w.all_(
                    s, "repeat_price", 0, done, lambda _, it: it & NONE == 0
                )
                facts |= w.all_(s, "repeat_ends", 0, least(done, a.count), lambda _, it: ULT(it, TOP))
                facts |= w.all_(s, "repeat_ends", a.count, a.count + 16, name=" pads")
            return facts

        def choosing(s):
            done = s["i"]
            facts = {"i": And(ULE(done, a.count), self.leads(wide(s["cheapest"]), done))} | self.chained(s, done)
            facts |= w.all_(s, "before", 0, done + 1, lambda at, it: If(at == 0, it == NONE, self.leads(it, done)))
            return facts | w.all_(
                s, "inside", 0, a.count + 2, lambda at, it: If(ULT(at, done), self.leads(it, done), it == NEVER)
            )

        return [
            Loop("at < to + 128;", falling, up("at"), forget={"rest": 4}, defined=["rest", "literal", "first_literal"]),
            Loop("at-- > floor;", adding, down("at"), defined=["sum"]),
            Loop("i < count + 2;", preparing, up("i"), forget={"number": 4}, defined=["repeat"]),
            Loop("i < count; i = Opaque(i + 1))", choosing, up("i"), defined=["cheapest"]),
        ]


PATH = dict.fromkeys(["path_starts", "path_ends", "path_distances"])


class Further(Link):
    writes, options, small = {}, {}, ()

    def pre(self, s, a):
        w, at = self.w, signed(resized(a.at))
        is_in = And(rising(0, at, TOP), a.c.origin + at >= 0, ULE(a.c.origin + at, w.end))
        start = signed(resized(a.start))
        is_in = And(is_in, rising(at, start, TOP), ULE(a.c.origin + start, w.end))
        is_in = And(is_in, order(8, a.c.start - a.c.origin, BEHIND), w.reaches(a.distance, a.c.origin + start))
        return {"at": And(is_in, w.has(s, "first", larger(at - 3, a.c.start - a.c.origin - 8)))}

    def filled(self, s, a, to):
        start = a.c.start - a.c.origin
        return {"start": order(200, start, least(to, BEHIND))} | self.w.all_(s, "first", start - 8, to)

    def post(self, s, a, result):
        at = a.c.origin + signed(resized(a.at))
        is_match = And(order(64, result[0], self.w.end - at), result[1] != 0, self.w.reaches(result[1], at))
        return {"match": Or(result[0] == 0, is_match)}

    def cuts(self, a):
        best, left = lambda s: self.post(s, a, [s["most"], s["best"]]), lambda s: s["__end"] - s["__begin"]
        others = lambda s: [s.pointer(s["__begin"]).offset == it for it in (0, 4, 8)]
        return [Loop("other : {", best, left, others, defined=["most", "best"])]


class Rejoin(Further, DeriveRoughly):
    refs, sets, writes, options, small = {"trail": "Trail", "paid": 4}, [*TRAILING, "paid.it"], {}, {}, ["i", "last"]

    def pre(self, s, a):
        w, end = self.w, signed(resized(a.end))
        is_place = lambda it: rising(0, it, TOP)
        facts = {"end": And(is_place(end), ULE(a.c.origin + end + 4, w.end), a.c.origin + end >= 0)}
        for name, it in [("i", a.i), ("next", least(a.i + 1, a.last))]:
            is_match = [w.has(s, f"path_{it_}", it, is_place, signed) for it_ in ("starts", "ends")]
            is_match.append(w.has(s, "path_distances", it, lambda it: ULT(it, 1 << 31)))
            is_in = w.get(s, "path_ends", it, signed) <= w.end - a.c.origin
            facts[name] = And(ULE(it, SPAN + 600), *is_match, Or(is_in, it == a.last))
        return facts | is_trail(w, a.trail) | self.priced(s)

    def post(self, s, a, result):
        now, end, from_ = a.trail.now(s), signed(resized(a.end)), signed(resized(result))
        at = a.c.origin + from_
        is_match = And(rising(end, from_, TOP + 1), ULE(at + 4, now.end), now.distance != 0)
        is_match = And(is_match, self.w.reaches(now.distance, at))
        return is_trail(self.w, now) | {"from": Or(from_ == -1, is_match)}

    def cuts(self, a):
        holds, left = lambda s: is_trail(self.w, a.trail.now(s)), lambda s: advancing(a.trail.now(s))
        return [Loop("while (trail.distance &&", holds, left), hopping(self.w)]


class PreferRepeats(Rejoin):
    refs, sets, writes, small = {"trail": "Trail"}, TRAILING, PATH, ["count", "ceiling"]

    def path(self, s, a, from_, to, anchor, also=lambda *_: True, name=""):
        w = self.w

        def holds(it, start):
            is_end = lambda end: And(rising(0, end, TOP), end <= w.end - a.c.origin, also(it, start, end))
            is_near = w.has(s, "path_distances", it, lambda it: w.reaches(it, a.c.origin + start))
            return And(rising(0, start, TOP), anchor <= start, w.has(s, "path_ends", it, is_end, signed), is_near)

        return w.all_(s, "path_starts", from_, to, holds, signed, name=name, others=[*PATH][1:])

    def pre(self, s, a):
        w, end = self.w, signed(resized(a.end))
        facts = {"small": And(ULE(a.count, 600), ULE(a.ceiling, 2432)), "older": self.flags[1] == 1 or w.older_len == 0}
        facts["end"] = And(order(w.start, a.c.origin + end, w.end), end <= TOP, ULE(w.start, a.c.origin + BEHIND))
        facts |= self.filled(s, a, a.ceiling - 64)
        return facts | self.path(s, a, 0, a.count, end) | is_trail(w, a.trail) | self.priced(s)

    def post(self, s, a, result):
        facts = {"few": ULE(result, 1500)} | is_trail(self.w, a.trail.now(s))
        return facts | self.path(s, a, 0, result, signed(resized(a.end)))

    def cuts(self, a):
        w, get, first = self.w, lambda s, *names: [signed(s[it]) for it in names], lambda: signed(resized(a.end))

        def counted(s):
            [covered] = get(s, "covered")
            return And(
                rising(first(), covered, TOP + 3),
                ULE(3 * (s["kept"] + SPAN), 3 * s["i"] + larger(covered, 0)),
            )

        def preferring(s):
            end, covered = get(s, "end", "covered")
            facts = {"i": And(order(SPAN, s["i"], SPAN + a.count + 1), ULE(s["kept"], 1500), counted(s))}
            last = [("starts", larger(*get(s, "last"), 0)), ("ends", larger(*get(s, "last"), 0) + 3), ("distances", 0)]
            facts["last"] = And([w.has(s, f"path_{b}", SPAN + a.count, lambda it: it == c) for b, c in last])
            facts["end"] = And(rising(first(), end, TOP), end <= w.end - a.c.origin, covered <= end + 3)
            facts["none"] = Or(end >= 0, And(s["kept"] == 0, *(s[it] == -1 for it in ("recent", "second", "third"))))
            facts["near"] = And([s[it] >= -1 for it in ("recent", "second", "third")])
            facts["recent"] = Or(s["kept"] == 0, w.get(s, "path_distances", s["kept"] - 1) == wide(s["recent"]))
            return (
                facts
                | is_trail(w, a.trail.now(s))
                | self.path(s, a, 0, s["kept"], first())
                | self.path(s, a, SPAN, SPAN + a.count, first(), name=" left")
            )

        def chosen(s):
            start, stop, covered, end = get(s, "start", "stop", "covered", "end")
            facts = {
                "match": And(
                    rising(0, start, stop, TOP), first() <= start, stop <= w.end - a.c.origin, covered <= stop + 3
                )
            }
            facts["distance"] = w.reaches(wide(s["distance"]), a.c.origin + start)
            is_again = And(s["i"] == s["was"] - 1, covered >= larger(s["had"], 0) + 3, covered == stop + 3)
            facts["on"] = Or(And(s["i"] == s["was"], covered >= s["had"]), is_again)
            facts["new"] = Implies(covered == stop + 3, And(end <= start, stop <= a.ceiling + 33))
            return facts | is_trail(w, a.trail.now(s))

        match = dict(
            forget=dict.fromkeys(["start", "stop", "distance", "covered"], 4) | {"i": 8},
            defined=["start", "stop", "distance", "covered"],
        )
        left = lambda s: s["__end"] - s["__begin"]
        others = lambda s: [s.pointer(s["__begin"]).offset == it for it in (0, 4, 8, 12)]
        return [
            Loop(
                "i < kSpan + count ||",
                preferring,
                lambda s: ~Concat(s["covered"] + (1 << 20), s["i"]),
                defined="end covered paid recent second third enough".split(),
                note=lambda s: {"was": s["i"], "had": signed(s["covered"])},
            ),
            Loop("other : {", chosen, left, others, **match),
            *(Cut(it, chosen, **match) for it in ("&& stop - start >= kLong", "const bool is_recent =")),
        ]


class Follow(PreferRepeats, Choose):
    small = ["links", "first", "firm"]
    ghosts, sets, writes = ["links"], WRITING + TRAILING, PATH | Write.writes | {"cuts": None}

    def pre(self, s, a):
        w, floor = self.w, larger(a.writer.anchor - a.c.origin, 0)
        facts = {
            "firm": And(
                ULE(a.firm, 2048 + BEHIND), order(a.writer.anchor, a.c.start, a.c.origin + a.firm - 1, w.end - 1)
            )
        }
        facts["first"] = And(ULE(a.first, NONE), self.leads(a.first, a.links), ULE(w.start, a.c.origin + BEHIND))
        facts |= self.priced(s) | self.links(s, a, a.links, floor, number(TOP)) | self.chained(s, a.links)
        facts |= self.filled(s, a, a.firm) | is_trail(w, a.trail)
        return facts | self.repeats(s, a, a.links, number(TOP), self.flags[0] == 1)

    def post(self, s, a, result):
        anchor = a.writer.now(s).anchor
        is_far = ULE(a.c.origin + a.firm, result + If(a.c.origin + a.firm == self.w.end, number(0), 64))
        return is_trail(self.w, a.trail.now(s)) | {
            "at": And(
                order(a.c.start + 1, result, self.w.end),
                order(anchor, result, most(anchor, a.c.origin + a.firm)),
                is_far,
            )
        }

    def cuts(self, a):
        w, anchor = self.w, lambda: a.writer.anchor - a.c.origin
        end = lambda s, it: w.get(s, "path_ends", it, signed)
        left = lambda s: If(s["i"] == NONE, 0, s["i"] + 1)

        def following(s):
            facts = {"i": And(ULE(s["i"], NONE), ULE(s["count"], 5000), ULE(s["count"] + 2 * left(s), 2 * a.links))}
            return facts | self.path(s, a, 0, s["count"], anchor())

        def apart(s, kept, count, unsure):
            also = lambda it, start, stop: And(
                start + 3 <= stop, stop + 3 <= end(s, it + 1), Or(ULT(it + unsure, count), stop > a.firm)
            )
            last = [w.has(s, it, count, lambda it: it == 32767) for it in ("path_starts", "path_ends")]
            return {"last": And(last)} | self.path(s, a, kept, count, anchor(), also, " kept")

        def dropping(s):
            kept, count, latest = s["kept"], s["count"], signed(s["latest"])
            facts = {"i": And(order(s["i"], kept, count), latest == end(s, kept), ULE(s["unsure"], count - kept))}
            facts["few"] = Or(kept == count, And(latest >= 0, 3 * (count - kept) + latest <= TOP + 3))
            facts["unsure"] = Or(latest <= a.firm, s["unsure"] == count - kept)
            return facts | apart(s, kept, count, s["unsure"]) | self.path(s, a, 0, s["i"], anchor())

        def ready(s):
            front = And(
                w.has(s, "cuts", -1, lambda it: it == anchor(), signed),
                w.has(s, "path_ends", s["kept"] - 1, lambda it: it == anchor(), signed),
            )
            return {"front": front} | apart(s, s["kept"], s["all"], s["unsure"])

        def cutting(s):
            get = lambda name, at: w.get(s, f"path_{name}", s["kept"] + at, resized)
            is_cut = lambda start, it, end: And(start <= TOP, rising(start + 3, it, end))
            holds = lambda at, it: If(
                at < 0,
                signed(it) == anchor(),
                is_cut(larger(get("starts", at), get("ends", at - 1)), it, get("ends", at)),
            )
            return {"i": steps(s["i"], 8, s["count"])} | w.all_(
                s, "cuts", -1, least(s["i"], s["count"]), holds, resized
            )

        def either(s):
            lanes = zip(*(s.value(it).split(4) for it in ("start", "early", "late", "next_end")))
            is_fine = lambda *it: And(
                Not(formula(Value.join(it).poison)), it[0].term <= TOP, rising(it[0].term + 3, it[1].term, it[2].term)
            )
            return {
                at: And(clauses(Implies(ULT(s["i"] + at, s["count"]), is_fine(*it)))) for at, it in enumerate(lanes)
            }

        return [
            Loop("i != kRepeated - 1;", following, left, defined=["i", "count"]),
            Cut(
                "int32_t latest =",
                lambda s: {"count": ULE(s["count"], 4416)}
                | is_trail(w, a.trail.now(s))
                | self.path(s, a, 0, s["count"], anchor()),
                forget={"count": 8},
                note=lambda s: {"all": s["count"]},
            ),
            Loop("i--;)", dropping, down("i"), defined=["latest", "unsure"]),
            Cut("for (size_t i = 0; i < count; i += 8)", ready),
            Loop(
                "i < count; i += 8)", cutting, up("i"), lemmas=w.touch("path_starts", lambda s: s["kept"] + s["i"] - 1)
            ),
            Cut("Store(cuts + i,", either, forget={"early": 4}),
            Note(
                "const int32_t start = std::max(starts[count]",
                lemmas=w.touch("path_starts", lambda s: s["kept"] + s["count"] - 1),
            ),
        ]


class SearchLinked(Searching, Link, DeriveRoughly):
    sets, options, refs = [*Searching.sets, "r.max_distance", r"other.(log|used)\d+"], {}, {"trail": "Trail"}
    writes = INDEXING | PRICES | Link.writes | Choose.writes | Follow.writes
    writes |= dict.fromkeys(["first", "valid", "attached", "attached_valid"])
    post, small = Step.post, ()

    def pre(self, s, a):
        facts = {"older": (self.w.older_len != 0) == (self.flags[0] == 1), "parser": ULT(self.w.parser - 1, 3)}
        return facts | super().pre(s, a)

    def cuts(self, a):
        w, origin = self.w, lambda s: s.value("c")[16:24].term
        place = lambda s, name: s[name] - origin(s)
        behind = lambda s: If(ULT(s["known"], s["at"]), number(BEHIND - 8), 192)
        filled = lambda s, to: w.all_(s, "first", behind(s), to, name=" filled")

        def priced(s, applies=True):
            is_parser = And(order(1, s["parser"], 3), Or(s["parser"] != 3, w.get(s, "is_exact") == 1))
            return {"parser": Implies(applies, is_parser)} | self.priced(s, applies)

        def searching(s):
            at, known = s["at"], s["known"]
            goes_on, next_ = And(ULE(at, known), ULT(at, w.end)), w.field(s, "own.index") + known - w.field(
                s, "own.next"
            )
            is_near = And(
                ULT(known, w.end),
                ULE(known, at + 80),
                order(576, place(s, "known"), 2368),
                place(s, "known") & 7 == 0,
                resized(next_) == 0,
            )
            facts = {
                "at": And(
                    order(1, at, w.end + 1), ULE(self.anchor(s), at), ULE(known, w.end), Implies(goes_on, is_near)
                )
            }
            facts["len"] = And(Or([s["len"] == 256 << it for it in range(4)]), ULT(s["favorite"], 1 << 31))
            kept = self.valid(s, place(s, "known") - 128, If(goes_on, place(s, "known"), 0))
            kept |= w.all_(s, "first", place(s, "known") - 128, place(s, "known"), applies=goes_on, name=" filled")
            return self.always(s) | self.trail(s) | facts | priced(s, s["priced"] != 0) | kept

        def range_(s):
            from_, to, start = s["from"], s["to"], s["start"]
            is_whole = Or(to == w.end, And(ULE(from_ + 256, to), to - from_ & 7 == 0))
            facts = {"to": And(order(from_ + 1, to, least(from_ + 2048, w.end)), is_whole)}
            facts["start"] = And(
                order(start, from_, start + 64), from_ - start & 7 == 0, Or(start == from_, ULT(s["known"], s["at"]))
            )
            return facts | self.valid(s, number(0), number(BEHIND), 192) | filled(s, BEHIND)

        def indexed(s):
            """What is in front of the chunk may yet be dropped."""
            first = If(ULT(s["known"], s["at"]), number(BEHIND), 0)
            facts = (
                self.always(s)
                | self.valid(s, first, place(s, "to"), 192)
                | w.all_(s, "valid", 0, LShR(place(s, "to"), 3) + 8)
                | filled(s, place(s, "to"))
            )
            marks = Or(w.has_other, And(ULT(1, w.field(s, "own.count")), ULT(w.field(s, "own.spacing1"), 4)))
            return facts | w.all_(s, "levels", 0, s["to"] - s["start"] + 31 & -32, applies=marks)

        needed = lambda s: w.all_(s, "first", place(s, "at") - 8, place(s, "to"), name=" filled")

        def clearing(s):
            floor = If(s["i"] == 192, number(192), least(s["i"], most(s["floor"], 192)))
            facts = {"i": And(s["i"] & 7 == 0, order(192, s["i"], 328))} | needed(s)
            return facts | self.valid(s, number(0), place(s, "to"), floor)

        def followed(s):
            is_far = ULE(s["to"], s["at"] + If(s["to"] == w.end, number(0), 80))
            is_far = And(is_far, Or(ULE(s["at"], s["to"]), ULT(w.field(s, "r.repeat0"), 1 << 31)))
            return self.always(s) | {
                "at": And(order(s["was"] + 1, s["at"], w.end), ULE(self.anchor(s), s["at"]), is_far)
            }

        def chosen(s):
            chunk = SimpleNamespace(c=SimpleNamespace(origin=origin(s)))
            facts = {"first": self.leads(wide(s["cheapest"]), s["links"])} | Choose.chained(self, s, s["links"])
            return facts | Choose.repeats(self, s, chunk, s["links"], place(s, "to") + 96, s["parser"] != 1)

        merging = lambda s: {"i": steps(s["i"], 8, s["to"] - s["start"])} | indexed(s)
        cuts = [Loop("start + i < to;", merging, up("i"))] * self.flags[0]
        return cuts + [
            Cut("const size_t recent = r.repeats[0];", self.trail, forget={"trail": 8}),
            Loop(
                "while (at < r.end)",
                searching,
                up("at"),
                note=lambda s: {"was": s["at"]},
                defined=["has_time", "parser", "idle"],
            ),
            Cut("uint32_t* found =", range_, forget={"to": 8, "start": 8}),
            Cut("const size_t hits =", self.always),
            Cut("memset(valid, 0xFF,", indexed, defined=["has_time"]),
            Loop("i += 32)", lambda s: {"i": order(s["from"], s["i"], s["to"])} | indexed(s), up("i")),
            Cut(
                "const size_t floor =",
                lambda s: priced(s) | needed(s) | self.valid(s, number(0), place(s, "to"), 192),
            ),
            Loop("i < floor;", clearing, up("i")),
            Cut("at = (parser == kLinked ?", chosen),
            *(
                Cut(it, followed)
                for it in ("if (at >= known + kCoveredMin)", "ladder.saved = std::clamp", "if (idle >= r.patience")
            ),
        ]

    leads = staticmethod(Choose.leads)


STEPS = {Write: 1, WriteOne: 1, BitsFor: 1, SearchBriefly: 1, Recall: 1, DeriveRoughly: 1, Probe: 1, Link: 2}
STEPS |= {Resume: 1, FindLast: 1, Choose: 3, Further: 1, Rejoin: 1, PreferRepeats: 4, Follow: 2, SearchLinked: 2}
