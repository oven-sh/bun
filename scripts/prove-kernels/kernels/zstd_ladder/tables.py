"""Comparing bytes, and keeping the tables up to date."""

from z3 import And, BitVec, If, Implies, LShR, Not, Or, UGE, ULE, ULT

from prover.ir.engine import Cut, Loop, Loops, NthLoop
from prover.ir.memory import ForAll, Hostile, Partial, Pointer, Region
from prover.values import select

from .world import BEHIND, SPAN, Step, cells, down, most, number, order, up, wide

CHUNK_MAX = 2048 + 96
rounded = lambda it, to: it + to - 1 & -to
steps = lambda it, step, end: And(it & step - 1 == 0, ULT(it, end + step))
HASHING = dict.fromkeys(["slots", "entries"])
INDEXING = HASHING | dict.fromkeys(["picked", "ranks", "levels"])
EACH_RUNG = dict(variant=up("k"), cases=lambda s: [s["k"] == it for it in range(12)], keeps_cases=True)
GROWING = [r"ladder.(log|used)\d+"]


class Plain(Step):
    searches = False


class CommonLen(Plain):
    def given(self, s, name, size):
        if name in "ab":
            return s.point(Pointer(self.w.parts["input"].region, BitVec(f"given {name}", 64), 0, 1))
        return super().given(s, name, size)

    def pre(self, s, a):
        input_ = self.w.parts["input"]
        return {it: input_.holds(s.offset(vars(a)[it], input_), a.max) for it in "ab"}

    def post(self, s, a, result):
        return {"len": ULE(result, a.max)}

    def cuts(self, a):
        return [Loops("len", lambda s: {"len": ULE(s["len"], a.max)}, up("len"))]


class OlderMatchLen(CommonLen):
    def pre(self, s, a):
        is_in = And(ULE(a.at, self.w.end), ULE(a.max, self.w.end - a.at))
        return {"at": And(is_in, ULT(a.at, a.distance), ULE(a.distance, a.at + self.w.older_len))}

    def cuts(self, a):
        return []


class MatchLen(Plain):
    def pre(self, s, a):
        return {"at": ULE(a.at, self.w.end), "distance": ULE(a.distance, a.at + self.w.older_len)}

    def post(self, s, a, result):
        return {"len": And(ULE(result, a.max), ULE(result, self.w.end - a.at))}


class MatchLenBefore(MatchLen):
    def post(self, s, a, result):
        return {"len": And(ULE(result, a.max), ULE(result, a.at), ULE(a.distance, a.at - result + self.w.older_len))}

    def cuts(self, a):
        return [Loops("len", lambda s: {"len": ULE(s["len"], s["room"])}, up("len"))]


def is_trail(w, it):
    is_near = Or(it.distance == 0, it.start == it.end, w.reaches(it.distance, it.start))
    return {"trail": And(it.is_defined, order(it.start, it.end, w.end), ULE(it.end - it.start, 255), is_near)}


advancing = lambda it: If(it.distance == 0, number(0), ~(it.start + it.end))
TRAILING = ["trail.start", "trail.end", "trail.distance", "trail.trust", "trail.replaced"]
TRAILING += ["trail.credit", "trail.rest", "trail.next_rest"]


class Advance(Plain):
    refs, sets = {"trail": "Trail"}, TRAILING

    def pre(self, s, a):
        return is_trail(self.w, a.trail)

    def post(self, s, a, result):
        now = a.trail.now(s)
        is_on = And(ULE(a.trail.end, now.start), Or(ULE(a.trail.end + 3, now.end), now.start == self.w.end))
        return is_trail(self.w, now) | {"on": Or(now.distance == 0, is_on)}

    def cuts(self, a):
        def found(s):
            passed, added, many = s["passed"], s["added"], s["many"]
            is_in = And(ULE(s["at"] + added + 4, self.w.end), ULE(passed - added + 4, s["old_len"]))
            return {"found": If(passed == many, added == 0, And(order(added, passed, many - 1), is_in))}

        def both(s):
            passed, added = s["both_passed"], s["both_added"]
            is_in = And(ULE(s["at"] + added + 4, self.w.end), ULE(passed - added + 4, s["old_len"]))
            return {"both": And(ULE(s["both_len"], 64), Or(s["both_len"] == 0, And(order(added, passed, 512), is_in)))}

        lines = lambda s: {"i": And(s["i"] & 31 == 0, ULE(s["i"], s["many"]))} | found(s) | both(s)
        defined = ["both_passed", "both_added", "both_len"]
        return [
            Loop("i <= kFew", lambda s: {"i": ULE(s["i"], 9)} | found(s), up("i")),
            Loop(": many);", lines, up("i"), defined=defined),
            Loop("k += kFew", lambda s: {"k": order(16, s["k"], s["many"] + 32)} | both(s), up("k"), defined=defined),
        ]


class IsShorter(Plain):
    def pre(self, s, a):
        most = a.at + self.w.older_len
        return {"at": And(ULE(a.at, self.w.end), ULE(a.distance, most), ULE(a.other, most))}


def hopping(w):
    holds = lambda s: {"at": And(ULE(s["at"], w.end), ULE(s["distance"], s["at"] + w.older_len))}
    return Loop("while (at < std::min(end, r.end)", holds, up("at"), defined=["budget"])


class Grow(Plain):
    """Nothing else changes `log`, so tables are always initialized so far."""

    sets = owns = ["rung.log", "rung.used"]

    def specification(self):
        self.table = Region("table", Partial(0, 4 << wide(BitVec("given rung.room_log", 32)), 0), align=4).parts[0]
        self.w.parts["table"], self.writes = self.table, {"table": None}
        self.pre = lambda s, a: self.filled(a.rung.log)
        return super().specification()

    def filled(self, log):
        return {"filled": ForAll(self.table, lambda at: at < 4 << log)}

    def post(self, s, a, result):
        return {"log": order(a.rung.log, a.rung.now(s).log, a.rung.room_log)}

    def proved(self, s, a, result):
        return self.post(s, a, result) | self.filled(a.rung.now(s).log)

    def cuts(self, a):
        def doubling(s):
            whole = 1 << a.rung.now(s).log
            is_set = lambda at: Or(at < 4 * whole, And(at >= 8 * s["i"], at < 8 * whole))
            return {"i": And(s["i"] & 3 == 0, ULE(s["i"], whole)), "table": ForAll(self.table, is_set)}

        return [
            Loop("rung.log++)", lambda s: self.proved(s, a, 0), lambda s: ~a.rung.now(s).log),
            Loop("i; i -= 4)", doubling, down("i")),
        ]


def bit(w, s, valid, it):
    return LShR(w.get(s, valid, LShR(it, 3)), it & 7) & 1 == 1


class IndexEach(Plain):
    symbol = "8IndexAllI"
    writes = {"found": lambda a: (0, (a.to - a.from_ & -8) + 8), "valid": lambda a: (0, LShR(a.to - a.from_, 3) + 1)}
    arrays = {"found": (4, writes["found"]), "valid": (1, writes["valid"])}
    options = {
        "variables": {
            "slots": lambda: [cells(128, 4)],
            "entries": lambda: [cells(128, 4)],
            "padded": lambda: [Hostile(0, 80, True)],
        }
    }

    def stores(self, a):
        return self.flags[1] == 1

    def pre(self, s, a):
        is_in = And(order(a.from_, a.to, self.w.end), ULE(a.to - a.from_, CHUNK_MAX))
        facts = {"range": And(is_in, Or(a.to == a.from_, ULE(a.to + a.rung.len, self.w.end + 1)))}
        facts["len"] = ULE(a.rung.len, 4) if self.flags[0] else order(4, a.rung.len, 8)
        return facts | {"small": And(ULE(a.index_bits, 28), ULT(a.reach, 1 << 31))}

    def found(self, s, a, count, bytes_):
        w, is_near = self.w, lambda at, it: Implies(bit(self.w, s, a.valid, at), ULT(it, 1 << 31))
        return w.all_(s, a.found, 0, count, is_near) | w.all_(s, a.valid, 0, bytes_)

    def post(self, s, a, result):
        return self.found(s, a, *(self.writes[it](a)[1] for it in ("found", "valid")))

    def cuts(self, a):
        w = self.w

        def ring(s, first, count):
            slots, entries = ((s.slot(it), 0) for it in ("slots", "entries"))
            has = lambda part, holds: w.each(
                s, part, lambda it: Implies(ULT(it - first & 31, count), w.has(s, part, it, holds))
            )
            return has(slots, lambda it: LShR(it, w.log) == 0) | has(entries, lambda _: True)

        def going(s):
            return (
                {"i": And(s["i"] & 7 == 0, ULE(s["i"], s["count"]))}
                | ring(s, s["i"], 24)
                | self.found(s, a, s["i"], LShR(s["i"], 3))
            )

        safe = lambda ahead: lambda s: [ULT(s["i"] + ahead, s["safe"]), UGE(s["i"] + ahead, s["safe"])]
        starting = lambda s: {"i": steps(s["i"], 8, 24)} | ring(s, number(0), s["i"])
        return [
            Loop("i < kRing - 8;", starting, up("i"), safe(0), defined=["indices"]),
            Loop("i + 8 <= count;", going, up("i"), safe(24), defined=["indices"]),
        ]


class IndexAll(IndexEach):
    symbol, sets, options, stores = "8IndexAllE", Grow.sets, {}, Step.stores
    writes = {"found": lambda a: (0, a.to - a.from_ + 8), "valid": lambda a: (0, LShR(a.to - a.from_, 3) + 9)}
    arrays = {"found": (4, writes["found"]), "valid": (1, writes["valid"])}

    def pre(self, s, a):
        facts = {"range": And(order(a.from_, a.to, self.w.end), ULE(a.to - a.from_, CHUNK_MAX))}
        return facts | {"small": And(ULE(a.rung.len, 8), ULT(a.reach, 1 << 31))}

    def post(self, s, a, result):
        return Grow.post(self, s, a, 0) | self.found(s, a, a.to - a.from_ + 8, LShR(a.to - a.from_, 3) + 8)

    def cuts(self, a):
        return [Loop("i + 64 <= count;", lambda s: {"i": ULE(s["i"], s["count"])}, up("i"), defined=["hits"])]


class Mark(Plain):
    writes = dict.fromkeys(["ranks", "levels"])
    options = {"variables": {"padded": lambda: [Partial(0, 33, 0)]}}

    def pre(self, s, a):
        return {"range": And(order(a.from_, a.to, self.w.end), ULE(a.to - a.from_, CHUNK_MAX))}

    def post(self, s, a, result):
        return self.w.all_(s, "levels", 0, rounded(a.to - a.from_, 32))

    def cuts(self, a):
        w, len_ = self.w, lambda: a.to - a.from_

        def ranking(s):
            facts = {"i": steps(s["i"], 32, len_() + 8)} | w.all_(s, "ranks", 0, s["i"])
            return facts | w.all_(s, "ranks", len_() + 8, len_() + 40, name=" behind")

        is_safe = lambda s: ULE(a.from_ + s["i"] + 33, w.end)
        return [
            Loop("from + i < to + 8;", ranking, up("i"), lambda s: [is_safe(s), Not(is_safe(s))]),
            Loop(
                "from + i < to;",
                lambda s: {"i": steps(s["i"], 32, len_())}
                | w.all_(s, "levels", 0, s["i"])
                | w.all_(s, "ranks", 0, len_() + 40),
                up("i"),
            ),
        ]


def ascending(w, s, places, count, low, end, mask=-1):
    holds = lambda at, it: And(
        ULE(low, it & mask), ULT(it & mask, end), Or(at == 0, ULE(w.get(s, places, at - 1) & mask, it & mask))
    )
    return w.all_(s, places, 0, count, holds)


class PickMarked(Plain):
    writes = {"picked": None}

    def pre(self, s, a):
        w, len_, first = self.w, rounded(a.to - a.from_, 32), LShR(a.from_, 3)
        facts = {"range": And(order(a.from_, a.to, 2048 + BEHIND), ULE(a.to - a.from_, CHUNK_MAX))}
        facts |= w.all_(s, "valid", first, first + LShR(len_, 3), applies=a.all_ == 0)
        return facts | w.all_(s, "levels", 0, len_)

    def picked(self, s, count, from_, len_):
        return {"count": ULE(count, len_)} | ascending(self.w, s, "picked", count, from_, from_ + len_)

    def post(self, s, a, result):
        return self.picked(s, result, a.from_, rounded(a.to - a.from_, 32))

    def cuts(self, a):
        def picking(s, more=0):
            (count, is_cell), done = self.w.place(s, "picked", "picked"), s["i"] + more
            facts = {"i": And(steps(s["i"], 32, a.to - a.from_), is_cell)}
            facts["place"] = And([wide(it) == a.from_ + done for it in s.lanes("place", 2)])
            return facts | self.picked(s, count, a.from_, done)

        bytes_ = lambda s: {"j": ULE(s["j"], 4)} | picking(s, 8 * s["j"])
        return [
            Loop("from + i < to;", picking, up("i"), forget={"place": 2}),
            Loop("j < 4;", bytes_, up("j"), forget={"place": 2, "bits": 4}, defined=["bits"]),
        ]


class PickRare(PickMarked):
    def pre(self, s, a):
        is_in = order(a.from_ - a.c.origin, a.to - a.c.origin, 2048 + BEHIND)
        return {"range": And(order(a.from_, a.to, self.w.end), is_in, ULE(a.to - a.from_, CHUNK_MAX))}

    def post(self, s, a, result):
        return self.picked(s, result, a.from_ - a.c.origin, rounded(a.to - a.from_, 32))

    def cuts(self, a):
        def picking(s):
            (count, is_cell), done = self.w.place(s, "picked", "picked"), s["from"] - a.from_
            return {"from": And(steps(done, 32, a.to - a.from_), is_cell)} | self.picked(
                s, count, a.from_ - a.c.origin, done
            )

        return [
            Loop("from += 32)", picking, up("from")),
            Cut("picked[0] = from", lambda s: {"bits": LShR(s["bits"], 32) == 3}, forget={"bits": 8}),
        ]


class Exchange(Plain):
    writes = HASHING

    def fixed(self):
        return super().fixed() | {"slots": self.w.anchor("slots"), "entries": self.w.anchor("entries") + 32}

    def stores(self, a):
        return self.flags[0] == 1

    def slots(self, s, from_, to, shares):
        return self.w.all_(s, "slots", from_, to, lambda _, it: LShR(it + If(shares, number(3), 0), self.w.log) == 0)

    def pre(self, s, a):
        return {"count": ULE(a.count, 2400)} | self.slots(s, 0, a.count, self.flags[1] == 1) | self.post(s, a, 0)

    def post(self, s, a, result):
        return self.w.all_(s, "entries", 0, a.count)

    def cuts(self, a):
        within = lambda s: {"i": ULE(s["i"], a.count)}
        swapping = lambda s: self.slots(s, s["i"], a.count, self.flags[1] == 1) | self.w.all_(
            s, "slots", 0, a.count + 24, name=" set"
        )
        return [
            Loop("i < count; i++) {", lambda s: within(s) | swapping(s), up("i")),
            NthLoop("i < count; i++)", lambda s: within(s) | self.post(s, a, 0), up("i")),
        ]


class IndexSome(Exchange):
    refs, sets, fixed, stores = {"count": 8}, ["count.it"], Step.fixed, Step.stores

    def __init__(self, world, function):
        super().__init__(world, function)
        is_short = "IndexSomeIt" in function.name
        self.arrays, self.mask = {"places": (2 if is_short else 4, lambda a: (0, a.count.it))}, -1 if is_short else 4095

    def pre(self, s, a):
        first = If(a.c.origin < 0, -a.c.origin, 0)
        return {"count": ULE(a.count.it, 2400)} | ascending(
            self.w, s, a.places, a.count.it, first, number(SPAN), self.mask
        )

    def post(self, s, a, result):
        return {"count": ULE(a.count.now(s).it, a.count.it)} | self.w.all_(s, "entries", 0, a.count.now(s).it)

    def cuts(self, a):
        w, count = self.w, lambda s: a.count.now(s).it

        def sorted_(s):
            """By induction."""
            last = lambda s: w.get(s, a.places, count(s) - 1) & self.mask
            part = a.places[0]
            s.memory[part] = type(s.memory[part])(part.name, None, s.memory[part].facts)
            s.run.assume_all(s, lambda s: w.all_(s, a.places, 0, count(s), lambda _, it: ULE(it & self.mask, last(s))))
            return {}

        def hashing(s):
            exchanges = any("HashSomeILb1" in it.function.name for it in s.frames)
            slots = (
                {}
                if exchanges
                else self.slots(s, 0, s["i"], ULT(16, w.log)) | {"large": Or(a.stores == 0, ULT(16, w.log))}
            )
            return {"i": ULE(s["i"], count(s))} | w.all_(s, "entries", 0, s["i"]) | slots

        return [
            Loop("while (count &&", lambda s: {"count": ULE(count(s), a.count.it)}, count),
            Cut(
                "if (stores && rung.log",
                lambda s: {
                    "last": Or(count(s) == 0, ULT(a.c.origin + (w.get(s, a.places, count(s) - 1) & 4095), s["end"]))
                },
                note=sorted_,
            ),
            Loop("i < count; i++) {", hashing, up("i")),
            Cut(
                "const uint64_t hash =",
                lambda s: {"at": ULT(a.c.origin + s["at"], s["end"])},
                forget={"at": 8},
                defined=["at"],
            ),
            Loop("offset < last;", lambda s: {"offset": ULE(s["offset"], 96)}, up("offset")),
        ]


class Override(Plain):
    improves = ["first"]

    def pre(self, s, a):
        facts = {"count": ULE(a.count, 2400)} | self.w.all_(s, "entries", 0, a.count)
        return (
            facts
            | {"reach": ULT(a.reach, 1 << 31)}
            | self.w.all_(s, "picked", 0, a.count, lambda _, it: ULT(it, SPAN - 8))
        )

    def cuts(self, a):
        return [Loop("i < count; i++)", variant=up("i"), defined=["hits"])]


def climbing(w, s, ladder, back):
    """For loops over rungs."""
    table = s.offset("table", w.parts[f"{ladder} entries"]) == select(s["k"] - back, w.tables(s, ladder))
    return {"k": order(back, s["k"], 11), "table": table, "ladder": w.is_ladder(s, ladder)}


class IndexAbove(PickRare):
    writes, improves, sets = INDEXING, ["first"], GROWING
    options = {"dead": ["kShortestLog"]}

    def marked(self, s, a):
        get = lambda it: self.w.field(s, f"{a.ladder}.{it}")
        applies = And(ULT(1, get("count")), ULT(get("spacing1"), 4))
        return self.w.all_(s, "levels", 0, rounded(a.to - a.from_, 32), applies=applies)

    def pre(self, s, a):
        first = LShR(a.from_ - a.c.origin, 3)
        valid = self.w.all_(s, "valid", first, first + LShR(a.to - a.from_, 3) + 4, applies=a.all_ == 0)
        return super().pre(s, a) | valid | self.marked(s, a)

    def still(self, s, a):
        """What was marked."""
        levels = self.w.parts["levels"]
        return {
            "still": ForAll(
                levels, lambda at: And(at < levels.start + rounded(a.to - a.from_, 32), levels.initialized(a.old)(at))
            )
        }

    def post(self, s, a, result):
        return {"longest": ULE(result, 96)} | self.still(s, a)

    def cuts(self, a):
        w, picked = self.w, lambda s: PickRare.post(self, s, a, s["count"])
        return [
            Loop("k < ladder.count;", lambda s: climbing(w, s, "own", 1) | self.post(s, a, s["longest"]), **EACH_RUNG),
            Cut("IndexSome(c,", lambda s: picked(s) | self.still(s, a), forget={"count": 8}),
        ]


class Cover(Plain):
    writes, indexes = INDEXING, True

    def pre(self, s, a):
        return {"range": And(ULE(a.end, self.w.end), ULE(a.from_, self.w.end))}

    def cuts(self, a):
        w, len_ = self.w, lambda s: s["to"] - s["from"]
        picked = lambda s, count: ascending(w, s, "picked", count, number(BEHIND), BEHIND + len_(s))

        def thinning(s):
            done, last = s["i"], w.get(s, "picked", s["i"] - 1)
            is_next = lambda at, it: And(
                ULE(BEHIND, it), ULT(it, BEHIND + len_(s)), Or(at == 4 * done, ULE(w.get(s, "picked", at - 1), it))
            )
            facts = (
                {"i": order(done, s["count"], 512)}
                | picked(s, done)
                | w.all_(s, "picked", 4 * done, 4 * s["count"], is_next, name=" left")
            )
            return facts | {"next": Or(done == 0, done == s["count"], ULE(last, w.get(s, "picked", 4 * done)))}

        touch = lambda s: {it: ULT(w.get(s, "picked", 4 * s["i"] + it), 1 << 16) for it in range(5)}
        return [
            Loop("from += kChunk)", lambda s: {"from": ULT(s["from"], 1 << 32)}, up("from"), joins_cases=True),
            Loop(
                "i < count; i++)",
                thinning,
                up("i"),
                lemmas=touch,
                forget={"count": 8},
                note=lambda s: {"all": s["count"]},
            ),
            Loop("k < rungs;", lambda s: climbing(w, s, "own", 1) | {"count": ULE(s["count"], s["all"])}, **EACH_RUNG),
        ]


class Fill(Plain):
    indexes = True
    writes, sets = INDEXING | dict.fromkeys(["first", "valid"]), [r"own.(log|used)\d+"]

    def pre(self, s, a):
        return {"to": ULE(a.to, self.w.end)}

    def cuts(self, a):
        w = self.w
        return [
            Loop("from += kChunk)", lambda s: {"ladder": w.is_ladder(s, "own")}, up("from"), joins_cases=True),
            Loop("k < ladder.count;", lambda s: climbing(w, s, "own", 0), **EACH_RUNG),
            Cut("Mark(c, from, end);", lambda s: {"ladder": w.is_ladder(s, "own")}, joins_cases=True),
        ]


class Skip(Step):
    sets, indexes = [r"own.(log|used)0"], True

    def pre(self, s, a):
        return {"at": ULE(a.at, self.w.end + 1)}

    def post(self, s, a, result):
        return {"at": order(a.at, result, most(a.at, self.w.end))}

    def cuts(self, a):
        return [
            Loop("at += 32)", lambda s: self.post(s, a, s["at"]), up("at")),
            Loop("picked &= picked - 1", variant=down("picked"), forget={"picked": 4}),
        ]


class Review(Step):
    sets, indexes = ["own.(len0|used0|term|sequences|literals|shortest)"], True

    def pre(self, s, a):
        return {"at": And(ULE(a.at, self.w.end), ULT(3, self.w.field(s, "own.len_min")))}

    def cuts(self, a):
        counts = self.w.parts["counts"]
        adding = lambda s: {
            "at": And(
                s.offset("__first", counts) & 3 == 0, order(s.offset("__first", counts), s.offset("__last", counts))
            )
        }
        len_ = lambda s: {"len": order(self.w.field(s, "own.len_min"), wide(s["len"]), 8)}
        return [
            Cut("const uint32_t *literals =", forget={it: 8 for it in ("missed", "score", "shortest")} | {"wanted": 4}),
            Loop("__first != __last;", adding, lambda s: s["__last"] - s["__first"]),
            Cut("if (rung.log + 1 ==", len_, forget={"len": 4}),
            Cut("ladder.term = std::max<size_t>(1024"),
            Loop("from < to; from++)", variant=up("from")),
        ]


class Forget(Step):
    writes = {"counts": None}

    def pre(self, s, a):
        return {"at": And(ULE(a.at, self.w.end), ULE(a.shift, 3))}

    def cuts(self, a):
        at = lambda s, it: s.offset(it, self.w.parts["counts"])
        fading = lambda s: {"at": And(at(s, "__begin") & 3 == 0, order(at(s, "__begin"), at(s, "__end")))}
        return [Loop("count : counts)", fading, lambda s: ~at(s, "__begin")), Loop("i += 3)", variant=up("i"))]


STEPS = {CommonLen: 1, OlderMatchLen: 1, MatchLen: 1, MatchLenBefore: 1, Advance: 1, IsShorter: 1}
STEPS |= {Grow: 1, IndexEach: 6, IndexAll: 1, Mark: 1}
STEPS |= {PickMarked: 1, PickRare: 1, Exchange: 3, IndexSome: 2, Override: 3, IndexAbove: 1, Cover: 1, Fill: 1}
STEPS |= {Skip: 1, Review: 1, Forget: 1}
