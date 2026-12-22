"""The optimal parsers."""

from types import SimpleNamespace

from z3 import And, BitVecVal, If, Implies, LShR, Not, Or, SignExt, ULE, ULT, simplify

from prover.ir.engine import Cut, Loop, Note, NthLoop, location, source
from prover.ir.memory import Written, clauses
from prover.ir.semantics import is_choice
from prover.ir.staged import resized
from prover.values import Value, formula, select

from .linked import NEVER, PATH, WRITING, BitsFor, Searching, Write, larger, rising
from .tables import EACH_RUNG, HASHING, INDEXING, TRAILING, advancing, ascending, climbing, hopping, is_trail, steps
from .world import BEHIND, BITS, SPAN, Ref, Step, cells, down, least, most, number, order, signed, up, wide

same = lambda it: it
FAR, DEAREST, CHEAPEST, FOUND = (1 << 24) - (1 << 12), NEVER // 4 * 3, (1 << 24) - (1 << 20), "found by node"
kind_of = lambda it: If(ULT(it, SPAN), number(0), If(ULT(it, 2 * SPAN), number(1), 2))
place_of = lambda it: If(ULT(it, SPAN), it, If(ULT(it, 2 * SPAN), it - SPAN, it - 2 * SPAN))
short = lambda it: SignExt(20, resized(it, 14))


class Painting(Step):
    """Positions that climb are from `low` up to `limit`, and keys up to `top`."""

    side, ghosts = "Graph", ["low", "limit", "top"]
    small = ghosts

    @property
    def classes(self):
        return wide(self.w.parser) - 3

    def is_near(self, c, distance, at):
        return And(distance != 0, c.origin + at >= 0, self.w.reaches(distance, c.origin + at))

    def earliest(self, c, distance):
        """From where on it is near."""
        first = larger(resized(distance, 34) - resized(c.origin + self.w.older_len, 34), resized(-c.origin, 34))
        return If(ULT(distance - 1, (1 << 31) - 1), first, 1 << 13)

    def earliest_for(self, s, c, key):
        if is_choice(key):
            return If(key.arg(0), *(self.earliest_for(s, c, it) for it in key.children()[1:]))
        distance = (1 << 24) - resized(simplify(resized(key, 24)))
        far = self.earliest(c, self.w.get(s, "far", wide(distance - FAR), resized))
        return If(
            ULT(distance, FAR), self.earliest(c, distance), If(ULT(wide(distance - FAR), c.far_count), far, 1 << 13)
        )

    def is_key(self, s, c, at, key):
        return Or(ULT(key, 1 << 24), self.earliest_for(s, c, key) <= short(at))

    def far(self, s, c):
        return {"far": ULT(c.far_count, 4096)} | self.w.all_(s, "far", 0, c.far_count, lambda _, it: ULT(it, 1 << 31))

    def is_painted(self, c, it, top):
        return And(
            ULT(it, 3 * SPAN),
            ULT(kind_of(it), self.classes),
            ULE(c.start - c.origin - 8, place_of(it)),
            ULT(place_of(it), top),
        )

    def painted(self, s, c, top, is_in=lambda _: True):
        holds = lambda it: self.w.has(s, "painted", it, lambda key: self.is_key(s, c, place_of(it), key), same)
        return self.far(s, c) | self.w.each(
            s, "painted", lambda it: Implies(And(self.is_painted(c, it, top), is_in(it)), holds(it))
        )

    def is_chunk(self, c, has_older=None):
        unused = [Or(ULT(a, self.classes), b == (1 << 31) - 1) for a, b in [(1, c.second), (2, c.third)]]
        facts = And(order(1, self.classes, 3), *unused, order(8, c.start - c.origin, BEHIND), ULE(c.start, self.w.end))
        return {"chunk": facts, "older": has_older != 0 or self.w.older_len == 0}

    def range_(self, a):
        is_in = order(a.c.origin + a.low, a.c.origin + a.limit, self.w.end)
        return {"range": And(is_in, order(BEHIND + 1, a.limit, a.top, 2048 + BEHIND + 16))}

    def is_seed(self, s, a, it, seed):
        """Without the mark."""
        at, lane = LShR(seed, 16), seed & 0xFFFF
        is_in = And(
            ULE(a.low, at),
            order(a.c.start - a.c.origin, at, a.limit - 1),
            place_of(lane) == at,
            ULT(kind_of(lane), self.classes),
        )
        return And(is_in, self.w.has(s, "distances", it, lambda it: self.is_near(a.c, it, at)))

    def is_marked(self, s, a, it, seed):
        at, distance = a.c.origin + LShR(seed, 16), self.w.get(s, "distances", it)
        is_inside = And(
            order(8, at, self.w.end - 24), ULE(24, self.w.end), Or(ULE(distance + 8, at), ULE(at + 24, distance))
        )
        is_plain = And(self.is_seed(s, a, it, seed), ULT(distance, FAR), self.w.reaches(distance + 8, at), is_inside)
        return If(ULT(seed, 1 << 31), is_plain, self.is_seed(s, a, it, seed ^ 0xFFFFFFFF))

    def seeds(self, s, a, from_, to):
        return self.w.all_(s, "seeds", from_, to, lambda it, seed: self.is_marked(s, a, it, seed), others=["distances"])

    def climbers(self, s, a, count):
        return ascending(self.w, s, "climbers", count, a.low, a.limit, 4095) | self.w.all_(s, "below", 0, count)


class Key(Painting):
    ghosts = small = ["spot"]
    sets, writes = ["c.far_count"], {"far": lambda a: (a.c.far_count, a.c.far_count + 1)}

    def pre(self, s, a):
        return {"match": And(ULE(a.len, 255), self.is_near(a.c, a.distance, a.spot))} | self.far(s, a.c)

    def post(self, s, a, result):
        c = a.c.now(s)
        facts = {"more": order(a.c.far_count, c.far_count, a.c.far_count + 1)} | self.far(s, c)
        facts["same"] = Or(
            ULT(1 << 12, result & 0xFFFFFF), ULT(result, 1 << 24), (1 << 12) - (result & 0xFFFFFF) == a.c.far_count
        )
        return facts | {"key": self.is_key(s, c, a.spot, resized(result))}


class Rival(Painting):
    ghosts = small = ["top"]

    def pre(self, s, a):
        is_in = And(order(a.c.start, a.at, a.to, self.w.end), order(a.to + 16 - a.c.origin, a.top, SPAN))
        facts = {"at": And(is_in, self.w.reaches(a.distance, a.at))}
        return facts | self.is_chunk(a.c) | self.painted(s, a.c, a.top)

    def post(self, s, a, result):
        return {"distance": Or(result == a.distance, And(result != 0, self.w.reaches(result, a.at)))}

    def cuts(self, a):
        is_ahead = lambda s: {"from": And(order(a.c.start, s["from"], a.at + 257), order(16, s["ahead"], 1024))}
        return [
            Loop("ahead *= 4)", is_ahead, up("ahead")),
            Loop("kind++)", lambda s: {"kind": ULE(s["kind"], self.classes)}, up("kind")),
            Loop("to + 15);", lambda s: {"i": order(a.c.start, s["i"], a.at + 257)}, up("i"), defined=["key"]),
        ]


class Trace(Painting):
    ghosts, small, refs = ["top"], ["top"], {"trail": "Trail"}
    sets, writes = ["c.far_count", "c.best", *TRAILING], dict.fromkeys(["painted", "far"])

    def pre(self, s, a):
        is_in = And(order(a.c.origin + BEHIND, a.to, self.w.end), ULE(a.to + 16 - a.c.origin, a.top))
        facts = {"to": And(is_in, order(BEHIND + 17, a.top, SPAN))}
        return facts | self.is_chunk(a.c) | self.post(s, a, None)

    def post(self, s, a, result):
        c = a.c.now(s)
        return is_trail(self.w, a.trail.now(s)) | {"best": c.is_defined} | self.painted(s, c, a.top)

    def cuts(self, a):
        periods = lambda s: [s.pointer(s["__begin"]).offset == it for it in (0, 4, 8, 12, 16)]
        is_flag, flag = lambda s: {"run": ULE(s["is_run"], 1)}, dict(defined=["is_run"], forget={"is_run": 1})
        return [
            Loop(
                "trail.start < to;",
                lambda s: self.post(s, a, None),
                lambda s: advancing(a.trail.now(s)),
                defined=["best", "last"],
            ),
            Loop("period : {", is_flag, lambda s: s["__end"] - s["__begin"], periods, **flag),
            Cut("&& !is_run", is_flag, **flag),
            Note("= std::max(painted[", note=lambda s: {"spot": s["start"] - a.c.origin}),
        ]


class Pick(Painting):
    refs, sets, blank = {"count": 8, "is_open": 4, "misses": 8}, ["count.it", "is_open.it", "misses.it"], ["misses.it"]
    writes = dict.fromkeys("seeds distances climbers below levels entries".split())

    def __init__(self, world, function):
        super().__init__(world, function)
        self.arrays = {"found": (4, lambda a: (-1, a.count.it + 8))} if self.flags[0] else {}

    def fixed(self):
        return super().fixed() | ({} if self.flags[0] else {"found": self.w.anchor("entries") + 32})

    def pre(self, s, a):
        w, count = self.w, a.count.it
        facts = (
            self.is_chunk(a.c, self.flags[1]) | self.range_(a) | {"small": And(ULE(count, 2144), ULE(a.reach, 1 << 27))}
        )
        if not self.flags[0]:
            return facts | self.climbers(s, a, count) | w.all_(s, "entries", -1, count)
        facts["first"] = And(a.first == a.low, ULE(a.first + count, a.limit))
        return facts | w.all_(s, "levels", 0, count) | w.all_(s, a.found, -1, count + 8)

    def post(self, s, a, result):
        count = a.count.now(s).it
        facts = {"counts": And(ULE(result, a.count.it), ULE(count, a.count.it), a.misses.now(s).is_defined)}
        return facts | self.seeds(s, a, 0, result) | self.climbers(s, a, count)

    def cuts(self, a):
        w, place = self.w, lambda s, it: self.w.get(s, "climbers", it) & 4095

        def picking(s):
            done, count, kept = s["i"], a.count.it, s["climbers"]
            facts = {"i": And(done & 7 == 0, ULE(done, count), ULE(s["seeds"], done), ULE(kept, done))}
            facts |= self.seeds(s, a, 0, s["seeds"]) | self.climbers(s, a, kept)
            if self.flags[0]:
                facts["place"] = And([wide(b) == a.first + done + n for n, b in enumerate(s.lanes("place", 4))])
                return facts | {"last": Or(kept == 0, ULT(place(s, kept - 1), a.first + done))}
            is_next = lambda at, it: And(
                order(a.low, it & 4095, a.limit - 1), Or(at == done, ULE(place(s, at - 1), it & 4095))
            )
            facts["last"] = Or(kept == 0, done == count, ULE(place(s, kept - 1), place(s, done)))
            facts |= w.all_(
                s, "climbers", done, count + 8, lambda at, it: Or(ULE(count, at), is_next(at, it)), name=" left"
            )
            return facts | w.all_(s, "below", done, count + 8, name=" left")

        def picked(s):
            lanes = zip(*(s.lanes(it, 4) for it in ("is_valid", "is_old", "lane", "is_special", "distance")))
            view = lambda it: SimpleNamespace(
                **vars(w) | dict(get=lambda *_: it, has=lambda *a: a[3](it), reaches=w.reaches)
            )
            facts = {}
            for n, (is_valid, is_old, lane, is_special, distance) in enumerate(lanes):
                self.w = view(wide(distance))
                holds, self.w = self.is_marked(s, a, 0, wide(lane ^ is_special)), w
                facts[n] = And(clauses(Implies(And(ULT(s["i"] + n, a.count.it), is_valid & ~is_old != 0), holds)))
            return facts

        vectors = ["is_valid", "is_old", "lane", "is_special"]
        return [
            Loop(
                "i + 8 <= count;",
                picking,
                up("i"),
                forget={"place": 4},
                defined=["seeds", "climbers", "hits"],
                lemmas=w.touch("climbers", lambda s: s["i"] + 8),
            ),
            Cut(
                "seeds += Append(",
                picked,
                forget=dict.fromkeys(vectors, 4),
                defined=[*vectors, "distance", "mark", "hits"],
            ),
        ]


class Measure(Painting):
    sets, writes = ["c.far_count", "c.best"], HASHING | dict.fromkeys("tags seeds distances painted far".split())
    small = [*Painting.small, "count"]

    def pre(self, s, a):
        facts = self.is_chunk(a.c, self.flags[0]) | self.range_(a) | {"count": ULE(a.count, 2144)}
        return facts | self.seeds(s, a, 0, a.count) | self.painted(s, a.c, a.top)

    def stop(self, a, it):
        is_in = And(ULE(a.c.start, it), order(a.c.origin + a.low, it, it + 247, self.w.end), a.stops == 1)
        return {"stop": Or(it == -1, is_in)}

    def post(self, s, a, result):
        return self.stop(a, result) | self.painted(s, a.c.now(s), a.top)

    def cuts(self, a):
        w = self.w
        zeros = lambda s, from_, *names: {
            b: c
            for it in names
            for b, c in w.all_(s, it, from_, a.count + 12, lambda _, it: it == 0, name=" pads").items()
        }
        compared = lambda s, from_, to: w.all_(s, "entries", from_, to, name=" compared")

        def keys(s, count):
            c = a.c.now(s)
            holds = lambda it, lane: And(
                self.is_painted(c, lane, a.top),
                w.has(s, "entries", it, lambda key: self.is_key(s, c, place_of(lane), key), same),
            )
            return w.all_(s, "slots", 0, count, holds, others=["entries"])

        def measuring(s):
            done, (unfinished, is_cell) = least(s["i"], a.count), w.place(s, "unfinished", "tags")
            facts = {
                "i": And(
                    steps(s["i"], 8, a.count),
                    is_cell,
                    ULE(unfinished, done),
                    *(wide(it) == s["i"] for it in s.lanes("number", 2)),
                )
            }
            facts |= (
                w.all_(s, "tags", 0, unfinished, lambda _, it: ULT(it, done))
                | keys(s, done)
                | compared(s, done, a.count)
            )
            facts |= w.all_(s, "seeds", 0, done, lambda it, seed: self.is_seed(s, a, it, seed), name=" plain")
            return (
                facts
                | self.seeds(s, a, done, a.count)
                | zeros(s, most(s["i"], a.count), "entries", "seeds", "distances")
            )

        def lens(s):
            pairs = enumerate(zip(s.lanes("start", 4), s.lanes("len", 4)))
            return {
                n: And(ULE(b, 8), ULE(c, 24), Or(ULT(s["i"] + n, a.count), And(b == 8, c == 0))) for n, (b, c) in pairs
            }

        def finishing(s):
            it, is_cell = w.place(s, "it", "tags")
            return (
                {
                    "count": s["count"] == a.count,
                    "stop": s["stop"] == -1,
                    "it": And(is_cell, ULE(it, w.place(s, "unfinished", "tags")[0])),
                }
                | keys(s, a.count)
                | self.painted(s, a.c.now(s), a.top)
            )

        def painting(s):
            facts = {"i": order(s["i"], s["count"], a.count)} | self.stop(a, s["stop"])
            return facts | keys(s, a.count) | self.painted(s, a.c.now(s), a.top)

        comparing = lambda s: {"i": ULE(s["i"], a.count)} | compared(s, 0, s["i"]) | zeros(s, a.count, "entries")
        best = lambda s: {"best": a.c.now(s).is_defined}
        return [
            Loop("i < count; i++) {", comparing, up("i")),
            Loop("i += 8, number += 8", measuring, up("i"), forget={"number": 2}, defined=["unfinished"]),
            Cut("Store(w.graph.seeds + i,", lens, forget={"start": 4, "len": 4}, defined=["start", "len"]),
            Loop(
                "it != unfinished;",
                finishing,
                lambda s: s["unfinished"] - s["it"],
                defined=["long_distance", "long_end", "count", "stop"],
            ),
            Note("keys[i] = Key(", note=lambda s: {"spot": s["at"] - s["back"] - a.c.origin}),
            NthLoop("i < count; i++) {", painting, up("i"), defined=["count", "stop"]),
            NthLoop("i < count; i++)", best, up("i")),
        ]


class Trust(Painting):
    ghosts, small, writes = (), (), {"shortest": lambda a: (a.from_ - a.c.origin, a.to - a.c.origin + 7)}

    def shortest(self, s, c, from_, to, end, applies=True):
        holds = lambda at, it: Or(
            ULE(to, at),
            ULT(it, 1 << 24),
            And(ULT(1 << 12, it & 0xFFFFFF), self.earliest(c, (1 << 24) - resized(resized(it, 24))) <= short(at)),
        )
        return self.w.all_(s, "shortest", from_, end, holds, applies=applies)

    def pre(self, s, a):
        facts = {"range": And(a.from_ == a.c.origin + BEHIND, ULE(a.to - a.from_, 2050), ULE(a.reach, 1 << 18))}
        return facts | self.post(s, a, 0, a.from_)

    def post(self, s, a, result, done=None):
        return self.shortest(s, a.c, BEHIND, (a.to if done is None else done) - a.c.origin, a.to - a.c.origin + 6)

    def cuts(self, a):
        def trusting(s):
            at, is_cell = self.w.place(s, "found", "shortest")
            room = [wide(b) == s["from"] + self.w.older_len + n for n, b in enumerate(s.lanes("room", 4))]
            facts = {
                "from": And(steps(s["from"] - a.from_, 8, a.to - a.from_), is_cell, at == s["from"] - a.c.origin, *room)
            }
            return facts | self.post(s, a, 0, s["from"])

        return [Loop("room += 8)", trusting, up("from"), forget={"room": 4})]


class Climb(Trust):
    ghosts, small, refs = ["top"], ["top"], {"ahead": "Lookahead"}
    sets = [*Measure.sets, r"ladder.((log|used|is_open)\d+|next)", "ahead.origin", "ahead.end"]
    writes = Pick.writes | Measure.writes | dict.fromkeys(["ranks", "valid", "attached"])
    writes |= dict.fromkeys(["first", "shortest"], lambda a: (0, If(a.stores == 1, number(SPAN), 0)))

    def next_(self, s, ladder):
        return wide(resized(self.w.field(s, f"{ladder}.next") - self.w.field(s, f"{ladder}.index")))

    def has_caught_up(self, s, ladder, at):
        """As far as it can."""
        return Or(
            self.next_(s, ladder) == at,
            And(ULE(self.next_(s, ladder), at), ULT(self.w.end, self.next_(s, ladder) + 96)),
        )

    def ahead(self, s, ahead, from_, next_):
        applies, first, end = ULT(from_, ahead.end), next_ - ahead.origin, ahead.end - ahead.origin
        is_in = And(order(next_, from_, ahead.end, self.w.end), order(BEHIND, first, end, 2048 + BEHIND))
        return {"ahead": And(ULE(ahead.end, self.w.end), Implies(applies, is_in))} | self.w.all_(
            s, "first", first, end + 8, applies=applies
        )

    def pre(self, s, a):
        w, c = self.w, a.c
        facts = {
            "range": And(
                a.from_ == c.origin + BEHIND,
                order(a.from_ + 1, a.to, w.end),
                order(a.to - c.origin + 16, a.top, 2048 + BEHIND + 16),
            )
        }
        facts["next"] = Or(c.start == a.from_, self.has_caught_up(s, a.ladder, a.from_))
        facts["again"] = Or(ULE(a.ahead.end, a.from_), And(a.stores == 1, a.to == a.ahead.end))
        facts |= self.ahead(s, a.ahead, a.from_, self.next_(s, a.ladder))
        return facts | self.is_chunk(c, self.flags[0]) | self.painted(s, c, a.top)

    def climbed(self, s, a, to, rungs):
        last = select(rungs - 1, self.w.rungs(s, a.ladder, "len"))
        facts = {
            "to": And(
                order(a.from_ + 1, to, a.to),
                Or(to == a.to, And(a.stores == 1, ULE(to + 246, self.w.end))),
                a.ahead.now(s).end == a.to,
            )
        }
        facts |= self.shortest(
            s, a.c, BEHIND, to - a.c.origin + 2, to - a.c.origin + 8, And(a.stores == 1, ULT(1, rungs), last == 3)
        )
        return facts | self.ahead(s, a.ahead.now(s), to, to) | self.painted(s, a.c.now(s), a.top)

    def post(self, s, a, result):
        facts = {
            "next": And(self.has_caught_up(s, a.ladder, result), Or(result == a.to, self.next_(s, a.ladder) == result))
        }
        return facts | self.climbed(s, a, result, self.w.field(s, f"{a.ladder}.count"))

    def cuts(self, a):
        w = self.w

        def rungs(s):
            """The first turn is not like the others."""
            facts = climbing(w, s, "own", 0) | {
                "longest": And(ULE(s["longest"], 96), ULE(s["count"], 2144), ULT(s["k"], w.field(s, "own.count")))
            }
            facts |= self.climbers(s, SimpleNamespace(low=s["low"], limit=s["limit"]), s["count"])
            return facts | self.climbed(s, a, s["to"], s["k"] + 1)

        def start(s):
            is_late = Or(a.c.start == a.from_, s["start"] == a.from_, ULT(w.end, s["start"] + 96))
            return {
                "stores": wide(s["stores"]) == a.stores,
                "start": And(
                    order(s["start"], a.from_, s["start"] + 96),
                    is_late,
                    Or(ULE(a.ahead.end, a.from_), ULE(self.next_(s, "own"), s["start"])),
                ),
            }

        def indexed(s):
            ahead = a.ahead.now(s)
            facts = {
                "ahead": And(
                    ahead.end == a.to,
                    ULE(BEHIND, a.from_ - ahead.origin),
                    order(200, s["start"] - ahead.origin, a.to - ahead.origin, 2048 + BEHIND),
                )
            }
            array = s.pointer(s["first"]).part, 0
            return (
                facts
                | {"ladder": w.is_ladder(s, "own")}
                | w.all_(s, array, s["start"] - ahead.origin, a.to - ahead.origin + 8)
            )

        return [
            Cut(
                "const auto measure =",
                start,
                None,
                lambda s: [s["stores"] == it for it in (0, 1)],
                {"start": 8, "stores": 1},
                keeps_cases=True,
                note=lambda s: {"low": s["start"] - a.c.origin, "limit": a.to - a.c.origin},
            ),
            Cut("uint32_t* const found =", indexed),
            Increment("k < ladder.count;", rungs, **EACH_RUNG),
        ]


class Increment(Cut):
    """At the end of each turn."""

    def places(self, function):
        return [("for.inc", 0)] * bool(super().places(function))


class Apart(Cut):
    """At all such lines, so that paths are not merged."""

    def places(self, function):
        code = [(label, at, it) for label in function.order for at, it in enumerate(function.blocks[label])]
        return {
            location(function, it): (label, at) for label, at, it in code[::-1] if self.at in source(function, it)
        }.values()


class Spread(Trust):
    small, writes = ["from", "to"], dict.fromkeys(["offers", "longest", "alarms", FOUND])

    def specification(self):
        if "ILm" in self.function.name:
            self.w.parser = self.w.fixed["r.parser"] = BitVecVal(3 + self.flags[0], 32)
        return super().specification()

    def pre(self, s, a):
        facts = {
            "range": And(
                a.from_ == a.c.start - a.c.origin - 8,
                order(a.from_, a.to, 2049 + BEHIND),
                self.classes == self.flags[0],
            )
        }
        return facts | self.painted(s, a.c, a.to + 7) | self.shortest(s, a.c, a.from_, a.to, a.to + 7)

    def lane(self, s, array, at, lane):
        return select(lane, self.w.cell(s, array, at).lanes(4))

    def offers(self, s, c, from_, to, is_final=lambda _: True, applies=True):
        w, len_of = self.w, lambda it: LShR(it, 8) & 255

        def is_offer(cell, it):
            at, len_ = place_of(cell), len_of(it)
            found = self.lane(s, FOUND, at, kind_of(cell) + 1)
            leads = self.earliest(c, -found) <= short(at)
            if is_final(at) is not True:
                leads = If(
                    is_final(at), leads, And(LShR(found, 24) == 255, self.earliest_for(s, c, found) <= short(at))
                )
            is_row = LShR(it, 16) == If(ULE(len_, 18), len_ << 6, 0xFFC0)
            return And(ULT((it & 255) - 127, 32), is_row, Or(len_ == 0, leads))

        is_in = lambda it: And(applies, ULT(kind_of(it), self.classes), ULE(from_, place_of(it)), ULT(place_of(it), to))
        is_one = lambda at, it: Or(
            [And(ULT(n, self.classes), it == len_of(w.get(s, "offers", at + n * SPAN))) for n in range(3)]
        )
        facts = w.each(
            s, "offers", lambda it: Implies(is_in(it), w.has(s, "offers", it, lambda offer: is_offer(it, offer)))
        )
        facts |= w.all_(s, "longest", from_, to, is_one, applies=applies) | w.all_(
            s, "alarms", from_, to, applies=applies
        )
        return facts | w.all_(s, FOUND, from_, to, lambda _, it: resized(it) == 0, applies=applies)

    def spread(self, s, c, from_, to, *rest, applies=True):
        return self.offers(s, c, from_, to, *rest, applies=applies) | self.w.all_(
            s, "longest", to, to + 16, name=" pads", applies=applies
        )

    def post(self, s, a, result):
        return self.spread(s, a.c, a.from_, a.to)

    def cuts(self, a):
        are_keys = lambda s, keys, at, end: [
            Or(end <= at(n), self.is_key(s, a.c, at(n), b)) for n, b in enumerate(keys)
        ]

        def spreading(s):
            carried = s.lanes("carried", 4)
            facts = {
                "i": steps(s["i"] - a.from_, 8, a.to - a.from_),
                "same": And([b == carried[n & -8] for n, b in enumerate(carried)]),
            }
            facts["carried"] = And(are_keys(s, carried[::8], lambda _: s["i"] - 1, a.to + 7))
            facts |= self.w.all_(s, "longest", a.to, a.to + 16, name=" pads")
            return facts | self.offers(s, a.c, a.from_, least(s["i"], a.to), lambda _: False)

        def keys(more):
            return lambda s: dict(enumerate(are_keys(s, s.lanes("keys", 4), lambda n: s["i"] + n, a.to + more)))

        lines = (
            "zero, 8, 8, 0, 1, 8, 8, 4, 5), 2));",
            "keys.s33333333",
            "shorter(carried[kind], iota)",
            "carried[kind] = keys",
        )
        fixing = lambda s: {"i": ULE(a.from_, s["i"])} | self.spread(s, a.c, a.from_, a.to, lambda at: ULT(at, s["i"]))
        return [
            Loop("i < to; i += 8)", spreading, up("i"), forget={"carried": 4}, defined=["carried"]),
            *(Forget(it, lemmas=keys(7)) for it in lines),
            Forget("negated[kind] = keys", lemmas=keys(0)),
            Loop("i < to; i++)", fixing, up("i")),
        ]


class Forget(Note):
    """All about `keys` but the lemmas."""

    def __init__(self, at, lemmas):
        def note(s):
            s.require("the keys are defined", Not(formula(s.value("keys").poison)))
            s.set_slot(s.slot("keys"), Value.join(Value.of(s.fresh("key", 32)) for _ in range(8)).bytes)
            s.assume(And(*lemmas(s).values()))
            return {}

        super().__init__(at, lemmas=lemmas, note=note)


PRICES = dict.fromkeys("near literal one_more_literal match_len offset cheapest_literal leeway runs".split())


class Derive(BitsFor):
    """The ghost `runs` has the price of each number of literals."""

    side, arrays, writes = "Graph", {}, PRICES | {"counts": None}
    options = {"variables": {"bits": lambda: [cells(1536, 4)]}}

    def priced(self, s, applies=True):
        w, run = self.w, lambda it: self.w.get(s, "runs", it)
        is_len = lambda len_, it: And(it & 2047 == len_ << 3, ULT(it, 1 << 21))
        is_run = lambda it: And(it & 2047 == 0, ULT(it, 1 << 20))
        is_step = lambda at, it: And(
            is_run(run(at)), is_run(run(least(at + 1, 63))), it == run(least(at + 1, 63)) - run(at)
        )
        tables = {
            "near": (
                0,
                320,
                lambda at, it: If(ULE((at & 15) + 3, LShR(at, 4) - 1), is_len((at & 15) + 3, it), it == NEVER),
            ),
            "literal": (0, 256, lambda _, it: is_run(it)),
            "one_more_literal": (0, 64, is_step, signed),
            "match_len": (3, 256, is_len),
            "offset": (0, 96, lambda at, it: And(it & 2047 == LShR(at, 5), order(run(0), it, 1 << 22))),
            "cheapest_literal": (0, 1),
            "leeway": (0, 64, lambda _, it: rising(-(1 << 26), it, 1 << 26), signed),
            "runs": (0, 64, lambda _, it: is_run(it)),
        }
        return {b: c for name, it in tables.items() for b, c in w.all_(s, name, *it, applies=applies).items()}

    def post(self, s, a, result):
        return self.priced(s)

    def cuts(self, a):
        w = self.w

        def note(first, price):
            def note(s):
                part, start, cell = w.parts["runs"], resized(first(s), BITS) * 4, s.value(price)
                s.require("the price is defined", Not(formula(cell.poison)))
                s.memory[part] = Written(s.content(part), start, 256 - start, lambda _: Value.of(cell.term), False)
                return {}

            return note

        pricing = lambda s: {"i": steps(s["i"], 8, number(256))} | w.all_(
            s, "literal", 0, s["i"], lambda _, it: And(it & 2047 == 0, ULT(it, 1 << 20))
        )
        logs = lambda s: {"logs": And([ULT(it, 1 << 18) for it in s.lanes("at_least", 4)[:32]])}
        return [
            Loop("i < 256;", pricing, up("i"), defined=["cheapest"]),
            Cut("memset(prices.one_more_literal", logs, forget={"at_least": 4}),
            Note("for (size_t code = 1, len = 1;", note=note(lambda s: number(0), "before")),
            Note("before = price;", note=note(down("len"), "price")),
        ]


class Walking(Spread, Derive):
    """The ghost `marks` has bit 3 for nodes on the way, bit 4 if four bytes follow, and the others for the matches that can start there (5: kind 7)."""

    ghosts, small, options = ["base", "first", "last"], ["first", "last"], {}
    refs, blank, writes = (
        {"this": "walk", "walk": "Walk"},
        ["walk.match_state"],
        dict.fromkeys(["state", "tags", "marks"]),
    )
    sets = [
        f"walk.{it}"
        for it in "low high in_one in_two price literal_price match_price literal_state match_state repeats at".split()
    ]

    def any_value(self, s, name, size, variable):
        """As `walk()` has it."""
        if name == "walk.at":
            return Value.of(wide(variable(name, 13)))
        if name[5:] in ("in_one", "in_two") or name.startswith("walk.") and name.endswith("price"):
            return Value.join([Value.of(variable(name, 32))] * 4)
        return super().any_value(s, name, size, variable)

    def range_(self, a):
        return {
            "range": And(
                order(8, a.first, a.last, 2048 + BEHIND),
                ULE(a.base + BEHIND, self.w.end),
                order(1, a.base + a.first, a.base + a.last, self.w.end),
                self.reaches(a, BitVecVal(-1, 32), a.first - 1),
            )
        }

    def can_start(self, s, a, at, kind=number(3)):
        mark = self.w.get(s, "marks", at)
        is_marked = If(kind == 7, mark & 32 != 0, Or(ULE(3, kind), LShR(mark, kind) & 1 == 1))
        return And(ULT(at, SPAN), mark & 24 == 24, is_marked)

    def is_cheap(self, s, it):
        return order(CHEAPEST + self.w.get(s, "runs"), it, DEAREST + (1 << 23))

    def is_arrival(self, s, a, at, it):
        len_ = LShR(it, 3) & 255
        is_real = And(ULE(3, len_), self.can_start(s, a, at - len_, it & 7), self.is_cheap(s, it))
        return If(len_ == 0, order(NEVER, it, NEVER + DEAREST + (1 << 23)), is_real)

    def arrivals(self, s, a):
        return self.w.all_(s, "arrivals", a.first, a.last + 320, lambda at, it: self.is_arrival(s, a, at, it))

    def reaches(self, a, it, at):
        """In a way that makes it plain that it goes on to hold."""
        return And(-it >= 0, resized(-it, 34) - resized(a.base + self.w.older_len, 34) <= short(at))

    def are_near(self, a, lanes, at):
        return And([self.reaches(a, it, at - 1) for it in lanes])

    def leads_back(self, s, a, state, at):
        literals = If(state[0] < 0, number(0), wide(state[0]))
        end = at - literals
        start = end - (LShR(self.w.get(s, "tags", end), 3) & 255)
        is_match = And(
            self.w.has(s, "tags", end),
            ULE(start + 3, end),
            self.can_start(s, a, start),
            self.reaches(a, state[1], start),
        )
        return Or(ULE(at - a.first, literals), is_match)

    def nodes(self, s, a, last):
        def holds(at, mark):
            state, found = (self.w.cell(s, it, at).lanes(4) for it in ("state", FOUND))
            kinds = [Implies(mark & 1 << n != 0, self.reaches(a, it, at)) for n, it in enumerate(found[1:])]
            kinds.append(Implies(mark & 16 != 0, ULE(a.base + at + 4, self.w.end)))
            kinds.append(Implies(mark & 32 != 0, self.reaches(a, state[0], at)))
            is_node = And(self.w.has(s, "state", at), self.are_near(a, state[1:], at), self.leads_back(s, a, state, at))
            return Implies(mark & 8 != 0, And(order(a.first, at, last), is_node, *kinds))

        return self.w.all_(s, "marks", 0, SPAN, holds, others=["state"])

    def visit(self, s, a, at, is_first=False):
        part, found = self.w.parts["marks"], self.w.cell(s, FOUND, at).lanes(4)
        mark = sum((If(self.reaches(a, it, at), BitVecVal(1 << n, 16), 0) for n, it in enumerate(found[1:])), 0)
        mark |= If(ULE(a.base + at + 4, self.w.end), BitVecVal(24, 16), 8)
        mark |= If(self.reaches(a, self.w.cell(s, "state", at).lanes(4)[0], at), BitVecVal(32, 16), 0)
        if is_first:
            s.memory[part] = Written(s.content(part), BitVecVal(0, BITS), 1 << 14, lambda _: Value.zero(2), False)
        s.memory[part] = Written(s.content(part), resized(at, BITS) * 2, 2, lambda _: Value.of(mark), False)
        return {}

    def walk(self, s, a, walk):
        w, at, is_defined = self.w, walk.at, Not(formula(walk.value(s, "match_state").poison))
        prices = [walk.in_one, walk.in_two, walk.price, walk.literal_price, walk.match_price]
        price, literal, match = (wide(it[0]) for it in prices[2:])
        state, after = walk.literal_state, walk.value(s, "match_state").lanes(4)
        is_run = And(
            order(CHEAPEST + w.get(s, "runs", least(wide(state[0]), 63)), literal, DEAREST),
            self.leads_back(s, a, state, at),
        )
        is_match = And(
            is_defined,
            after[0] == 0,
            self.is_cheap(s, match),
            self.are_near(a, after[1:], at),
            self.leads_back(s, a, after, at),
        )
        facts = {
            "defined": Not(
                formula(Value.join(walk.value(s, it[5:]) for it in Walking.sets if it not in Walking.blank).poison)
            ),
            "same": And([lane == it[0] for it in prices for lane in it[1:]]),
            "at": And(order(a.first, at, a.last), w.get(s, "marks", at) == w.get(self.visited(s, a, at), "marks", at)),
            "price": And(order(CHEAPEST, price, DEAREST), (price | literal | match) & 2047 == 0),
            "literals": And(ULE(wide(state[0]), (1 << 17) + at), self.are_near(a, state[1:], at)),
            "run": If(literal == NEVER, ULT(match, DEAREST), is_run),
            "match": If(ULT(match, NEVER), is_match, ULE(match, NEVER + DEAREST + (1 << 23))),
            "repeats": self.are_near(a, walk.repeats[1:], at),
            "recent": Or(at == a.first, resized(w.get(s, "state", at)) != 0, self.are_near(a, walk.repeats[:1], at)),
        }
        return {b: And(clauses(c)) for b, c in facts.items()} | self.window(s, a, walk) | self.nodes(s, a, at)

    def window(self, s, a, walk, is_new=False):
        facts = {"window": Not(formula((walk.value(s, "low") + walk.value(s, "high")).poison))}
        for n, it in enumerate([walk.in_one[0], walk.in_two[0], *walk.low, *walk.high], 1):
            self.w.relate(s, "marks", [walk.at] * is_new, [walk.at + n - (LShR(wide(it), 3) & 255)])
            facts[f"in {n}"] = And(clauses(self.is_arrival(s, a, walk.at + n, wide(it))))
        return facts | self.arrivals(s, a)

    def visited(self, s, a, at):
        s = s.copy(is_frozen=True)
        self.visit(s, a, at)
        return s

    def arriving(self, a):
        def after(s):
            walk, len_ = a.walk.now(s), LShR(s["tag"], 3) & 255
            state, start = walk.value(s, "match_state"), walk.at - len_
            holds = And(
                Not(formula(state.poison)),
                walk.match_state[0] == 0,
                *(self.reaches(a, it, start) for it in walk.match_state[1:]),
            )
            return self.w.touch("marks", lambda s: start)(s) | {"after": And(clauses(Implies(len_ != 0, holds)))}

        return [
            Note("const I32x4 is_match =", lemmas=after),
            Note("literal_price = by_literal,", note=lambda s: self.visit(s, a, a.walk.now(s).at)),
        ]


class WalkStep(Walking):
    symbol, writes = "4Walk4StepI", Walking.writes | {"arrivals": None}

    def pre(self, s, a):
        facts = self.range_(a) | {"more": ULT(a.walk.at, a.last)} | self.priced(s) | self.walk(s, a, a.walk)
        return facts | self.w.all_(s, FOUND, a.first, a.last + 1, lambda _, it: resized(it) == 0)

    def post(self, s, a, result):
        return {"step": a.walk.now(s).at == a.walk.at + 1} | self.walk(s, a, a.walk.now(s))

    def cuts(self, a):
        return self.arriving(a)


class OfferLong(Walking):
    sets, writes, small = (), {"arrivals": None}, [*Walking.small, "at", "len"]

    def pre(self, s, a):
        facts = {
            "offer": And(order(a.first, a.at, a.last), order(19, a.len, 255), self.can_start(s, a, a.at, a.price & 7))
        }
        facts["price"] = And(
            a.price & 2040 == 0, order(CHEAPEST + self.w.get(s, "runs"), a.price, DEAREST + (1 << 22) + 7)
        )
        return self.range_(a) | facts | self.priced(s) | self.arrivals(s, a)

    def post(self, s, a, result):
        return self.arrivals(s, a)

    def cuts(self, a):
        return [Loop("from += 8)", lambda s: {"from": order(19, s["from"], 255)} | self.arrivals(s, a), up("from"))]


class IsDearer(Derive):
    writes, options = {}, {}

    def pre(self, s, a):
        is_in = And(ULE(a.at, self.w.end), order(3, a.len, self.w.end - a.at), ULT(a.distance, 1 << 31))
        return {"match": And(is_in, ULE(a.recent, a.at + self.w.older_len))} | self.priced(s)

    post = Step.post

    def cuts(self, a):
        return [hopping(self.w)]


class Linger(WalkStep):
    refs, sets = Walking.refs | {"hop": 8}, [*Walking.sets, "hop.it"]

    @property
    def options(self):
        return {"dead": ["kind++;"] * (self.flags[0] == 1)}

    def ready(self, s, a):
        facts = {"ghosts": And(a.base == a.c.origin, a.first == a.from_, self.classes == self.flags[0])}
        return self.range_(a) | facts | self.priced(s) | self.spread(s, a.c, a.first, a.last + 1)

    def pre(self, s, a):
        facts = {"more": And(a.last == a.to, ULT(a.walk.at, a.last), ULE(a.base + a.walk.at + 4, self.w.end))}
        return facts | self.ready(s, a) | self.walk(s, a, a.walk)

    def given(self, s, name, size):
        return super().given(s, {"from": "first", "to": "last", "to.it": "last"}.get(name, name), size)

    def is_match(self, a, match, at):
        return And(order(4, match[0], self.w.end - a.base - at), ULT(match[1], 1 << 31))

    def post(self, s, a, result):
        at = a.walk.now(s).at
        return {"on": If(result[0] == 0, ULT(a.walk.at, at), self.is_match(a, result, at))} | self.walk(
            s, a, a.walk.now(s)
        )

    def cuts(self, a):
        w, walk, hops = self.w, lambda s: self.window(s, a, a.walk.now(s), True), self.flags[1]

        def noted(s):
            is_near = Or(a.walk.at == a.first, self.are_near(a, a.walk.repeats[:1], a.walk.at))
            follows = Implies(s["follows_match"] != 0, And(self.can_start(s, a, a.walk.at, number(7)), is_near))
            return {"follows": follows} | self.walk(s, a, a.walk)

        def repeating(s):
            len_, distance = s.lanes("repeated", 8)
            most = number(7) if hops else wide(LShR(7, s["follows_match"]))
            facts = {"left": ULE(wide(s["left"]), most), "flag": ULE(s["follows_match"], 1)}
            facts["hop"] = a.hop.now(s).is_defined
            return facts | {"repeated": And(ULE(len_, 255), w.reaches(distance, a.base + a.walk.at))} | walk(s)

        def looking(s):
            lens = [LShR(w.get(s, "offers", a.walk.at + n * SPAN), 8) & 255 for n in range(self.flags[0])]
            return {"kind": Or([And(ULE(s["kind"], n), it == s["len"]) for n, it in enumerate(lens)])}

        def other(s):
            at = a.base + a.walk.at
            return {"near": And(w.reaches(s["found"], at), ULE(s["whole"], w.end - at))}

        window, both = {"*walk": [range(0, 64, 4)]}, {"found": 8, "whole": 8}
        skipped = lambda s: {"skipped": order(1, s["skipped"], least(a.last - a.walk.at, 255))}
        return self.arriving(a) + [
            *[Cut("Match repeated = {};", noted, forget={"hits": 4}, defined=["hits"])] * hops,
            Loop(
                "left &= left - 1",
                repeating,
                down("left"),
                forget=window | {"left": 4},
                defined=["left", "follows_match"],
            ),
            Loop("!= len)", looking, up("kind"), lambda s: [s["kind"] == it for it in range(3)], defined=["len"]),
            *[Cut("if (whole / 2 >=", other, forget=both, defined=[*both])] * hops,
            Cut(
                "const size_t whole =",
                lambda s: {"near": w.reaches(s["distance"], a.base + a.walk.at)},
                forget={"distance": 8},
                defined=["distance"],
            ),
            Cut("if (follows_match && at != from)", lambda s: self.arrivals(s, a), defined=["len"]),
            Apart("walk.Step<kHops>(", lambda s: self.arrivals(s, a)),
            *map(Cut, ["return { whole,", "walk.at += skipped;"]),
            Loop(
                "skipped += 16",
                lambda s: {"skipped": order(1, s["skipped"], 300)},
                up("skipped"),
                defined=["left", "len"],
            ),
            Cut("uint32_t* arrivals =", skipped, forget={"skipped": 8}, defined=["skipped"]),
            Cut("if (arrivals += skipped;", lambda s: self.arrivals(s, a)),
        ]


class Parse(Linger):
    refs, sets = {"to": 8, "walk": "Walk"}, ["to.it"]

    def pre(self, s, a):
        facts = {"to": a.last == a.to.it, "older": self.flags[1] == 1 or self.w.older_len == 0}
        facts["state"] = And(ULE(a.state[0], 1 << 17), self.are_near(a, a.state[1:], a.first))
        return facts | self.ready(s, a)

    def post(self, s, a, result):
        to = a.to.now(s).it
        facts = {"to": And(order(a.first, to, a.last), self.w.get(s, "marks", to) & 8 != 0)}
        return facts | {"match": If(result[0] == 0, to == a.last, self.is_match(a, result, to))} | self.nodes(s, a, to)

    def cuts(self, a):
        walk = lambda s: Ref(s, s.address_of("walk"), self.layout("walk")[2])
        all_ = {"walk": [range(0, 192, 4), range(192, 200, 8)]}

        walking = lambda s: {"to": a.to.now(s).it == a.last} | self.walk(s, a, walk(s))

        def offered(s):
            def holds(len_, it):
                is_real = And(
                    it & 2040 == len_ << 3,
                    self.can_start(s, a, walk(s).at, it & 7),
                    order(self.w.get(s, "runs"), it, 1 << 23),
                )
                return Or(is_real, And(it & 2040 == 0, order(NEVER, it, NEVER + (1 << 22))))

            return {n: holds(n, wide(it)) for n, it in enumerate(s.lanes("low", 4) + s.lanes("high", 4), 3)}

        def unmark(s):
            part, mark = self.w.parts["marks"], Value.of(self.w.get(s, "marks", a.last, same) & ~32)
            s.memory[part] = Written(s.content(part), resized(a.last, BITS) * 2, 2, lambda _: mark, False)
            return {}

        return [
            Note("const uint8_t* bytes =", note=lambda s: self.visit(s, a, a.first, True)),
            Loop("while (walk.at < last)", walking, lambda s: ~walk(s).at, forget=all_, defined=["hop"]),
            Cut("const U32x8 price =", offered, forget={"low": 4, "high": 4}, defined=["low", "high"]),
            Cut(
                "Store(repeats, walk.repeats);",
                lambda s: self.window(s, a, walk(s), True),
                forget={"walk": [range(0, 64, 4)]},
            ),
            Cut("Walk saved = walk;", forget={"hits": 4}, defined=["hits"]),
            *map(Cut, ["walk = saved;", "to = saved.at;", "walk.Step<kHops>(w, before[1]);"]),
            Cut("state[0] = to - from;", note=unmark),
            Loop("while (walk.at < to)", walking, lambda s: ~walk(s).at, forget=all_),
            Loop("i < to; i++)", lambda s: {"i": ULE(a.first, s["i"])}, up("i"), defined=["sum"]),
        ]


class Retrace(Walking):
    ghosts, small, sets, writes = (), ["from", "to", "firm"], WRITING, PATH | Write.writes

    def arguments(self, s, values):
        a = super().arguments(s, values)
        a.base, a.first, a.last = a.c.origin, a.from_, a.to
        return a

    def pre(self, s, a):
        facts = {
            "firm": And(
                order(a.from_, a.firm, a.to),
                Or(a.firm != a.from_, a.firm == a.to),
                self.w.get(s, "marks", a.to) & 8 != 0,
            )
        }
        facts["behind"] = And(ULE(a.writer.anchor, a.base + a.from_), ULE(self.w.start, a.base + BEHIND))
        return self.range_(a) | facts | self.nodes(s, a, a.to)

    def post(self, s, a, result):
        at = result - a.base
        is_on = If(a.firm == a.to, at == a.to, And(order(a.from_ + 1, at, a.to), ULE(a.firm, at + 255)))
        return {"at": And(is_on, ULE(a.writer.now(s).anchor, result))}

    def cuts(self, a):
        w = self.w

        def retracing(s):
            at, first, end = s["at"], s["first"], s["end"]

            def holds(it, start):
                next_ = If(it == 895, a.to, w.get(s, "path_starts", it + 1))
                is_end = lambda stop: And(
                    order(start + 3, stop, least(start + 255, next_)),
                    ULE(stop, a.to),
                    Or(ULT(it, end), ULT(a.firm, stop)),
                )
                return And(
                    ULE(at, start),
                    w.has(s, "path_ends", it, is_end),
                    w.has(s, "path_distances", it, lambda it: ULT(it, 1 << 31)),
                )

            facts = {"at": And(order(a.from_, at, a.to), w.get(s, "marks", at) & 8 != 0, order(first, end, 896))}
            facts["room"] = And(ULE(3 * (896 - first), a.to - at), Or(ULE(at, a.firm), end == first))
            return facts | w.all_(s, "path_starts", first, 896, holds, others=[*PATH][1:])

        ends = w.touch("path_starts", down("first"), lambda s: s["end"] - 1, lambda s: s["end"] - 2)
        return [
            Loop("at - from >", retracing, down("at"), defined=["at", "first", "end"]),
            Note("const uint8_t* bytes =", lemmas=w.touch("marks", down("at"))),
            Note("writer.Write(", lemmas=ends),
        ]


class SearchOptimal(Searching, Climb, Walking):
    ghosts, small, refs, blank, post = (), (), {"ahead": "Lookahead", "trail": "Trail"}, (), Step.post
    sets = [*Searching.sets, r"other.((log|used|is_open)\d+|next)"]
    writes = dict.fromkeys(INDEXING | Climb.writes | Spread.writes | Derive.writes | WalkStep.writes | Retrace.writes)

    def pre(self, s, a):
        facts = {
            "older": (self.w.older_len != 0) == (self.flags[0] == 1),
            "parser": Or([self.w.parser == it for it in self.parsers]),
        }
        return facts | Searching.pre(self, s, a)

    def cuts(self, a):
        w, ref = self.w, self.ref
        top = lambda s: s["to"] + 16 - ref(s, "c").origin

        def known(s, applies):
            c, at, known = ref(s, "c"), s["at"], s["known"]
            is_in = And(
                order(w.start, c.origin + BEHIND, known - 1), order(8, at - c.origin, known - c.origin, 2048 + BEHIND)
            )
            facts = {
                "known": And(
                    ULE(known, w.end), Implies(applies, is_in), Or(ULE(known, at), self.has_caught_up(s, "own", known))
                )
            }
            facts |= self.ahead(s, ref(s, "ahead"), most(known, at), self.next_(s, "own")) | self.priced(
                s, ULT(at, s["priced"])
            )
            facts |= self.always(s) | self.trail(s) | {"hops": ULE(s["hops"], 1)}
            return facts | self.spread(s, c, at - c.origin, known - c.origin + 1, applies=applies)

        def searching(s):
            at, goes_on = s["at"], And(ULE(s["at"], s["known"]), ULT(s["at"], w.end))
            facts = {"at": And(order(2 - self.flags[0], at, w.end), ULE(self.anchor(s), at), ULE(s["is_used_up"], 1))}
            is_near = Implies(goes_on, And(ULT(s["known"], w.end), ULE(s["known"], at + 270)))
            return facts | {"used up": If(s["is_used_up"] == 1, is_near, ULT(at, s["known"]))} | known(s, goes_on)

        def classes(s):
            c = ref(s, "c")
            return {
                "classes": And(
                    [Or(ULT(n, self.classes), it == (1 << 31) - 1) for n, it in [(1, c.second), (2, c.third)]]
                )
            }

        painted = lambda s, kinds=number(3): self.painted(s, ref(s, "c"), s["top"], lambda it: ULT(kind_of(it), kinds))
        clearing = lambda s: {"kind": ULE(wide(s["kind"]), self.classes)} | painted(s, wide(s["kind"]))
        keeping = lambda s: {"i": ULE(s["i"], s["kept"])} | painted(s, wide(s["kind"]) + 1)
        range_ = lambda s: {
            "to": And(
                order(s["from"] + 1, s["to"], least(s["from"] + 2048, w.end)),
                Or(ULE(ref(s, "ahead").end, s["from"]), s["to"] == ref(s, "ahead").end),
            )
        }
        parsing = lambda s: {"base": ref(s, "c").origin, "first": s["at"] - ref(s, "c").origin, "last": s["to'"]}
        planned = lambda s: {"planned": order(s["at"] + 1, s["planned"], s["known"])} | self.priced(s)

        def parsed(s):
            ghosts = SimpleNamespace(
                **{it: s[it] for it in Walking.ghosts}, to=SimpleNamespace(now=lambda s: SimpleNamespace(it=s["to'"]))
            )
            return Parse.post(self, s, ghosts, s.lanes("match", 8))

        return [
            Cut("const auto spread =", classes, forget={"c": [range(44, 52, 4)]}),
            Cut("bool is_used_up =", self.trail, forget={"trail": 8}),
            Loop("while (at < r.end)", searching, up("at"), note=lambda s: {"was": s["at"]}, defined=["hops"]),
            Cut("for (int32_t kind = 0;", range_, forget={"to": 8}, note=lambda s: {"top": top(s)}),
            Loop(
                "kind < classes;",
                clearing,
                up("kind"),
                lambda s: [s["kind"] == it for it in range(4)],
                keeps_cases=True,
            ),
            Loop("i < kept;", keeping, up("i")),
            Note("painted[i] = Key(", note=lambda s: {"spot": s["at"] + s["i"] - ref(s, "c").origin}),
            Note("= std::max(w.graph.painted[", note=lambda s: {"spot": s["start"] - ref(s, "c").origin}),
            Cut("to = Climb<kHasOlder>", painted, joins_cases=True),
            Loop("hint < r.hint_count", lambda s: self.always(s) | painted(s), up("hint")),
            Cut("if (at - writer.anchor >= r.patience && at >= retry)", painted),
            Cut(
                "const size_t step =",
                lambda s: {"more": And(s["at"] == s["was"], ULT(s["at"], s["known"]))} | known(s, True),
            ),
            Cut("size_t to = planned", planned, forget={"planned": 8}),
            Note("const Match match =", note=parsing),
            Cut("const size_t margin =", parsed),
            Loop("i < at; i++)", variant=up("i"), defined=["kinds", "price"]),
            Cut("if (match.len) {"),
        ]

    options = {"dead": ["= classes == 3 ?", "i < classes ?"]}
    is_match, parsers = Linger.is_match, [4, 5, 6]


STEPS = {
    Key: 1,
    Rival: 1,
    Trace: 1,
    Pick: 4,
    Measure: 3,
    Trust: 1,
    Climb: 2,
    Spread: 3,
    Derive: 1,
    WalkStep: 2,
    OfferLong: 1,
    IsDearer: 1,
    Linger: 6,
    Parse: 12,
}
STEPS |= {Retrace: 1, SearchOptimal: 2}
