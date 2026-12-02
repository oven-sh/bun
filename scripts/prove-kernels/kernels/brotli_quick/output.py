"""What writes meta-blocks in `src/jsc/bindings/highway_brotli_quick.cpp`."""

import re
from functools import partial
from types import SimpleNamespace

from z3 import And, BitVec, BoolVal, If, Implies, LShR, Not, Or, UGE, UGT, ULE, ULT

from prover.ir.engine import Cut, Loop, Loops, Note, NthLoop
from prover.ir.memory import Bytes, ForAll, Hostile, Partial, Pointers, Region
from prover.ir.semantics import undefined
from prover.ir.staged import resized
from prover.values import Value, formula

from .world import MAX_ROOM, SYMBOLS, WRITING, Generic, by_induction, down, local, most
from .world import number, order, provided, symbol, up, wide

MANY, WRITER = 1 << 19, (24, 8, {"at": (0, 8), "bits": (8, 8), "count": (16, 8)})
MAP, LITERALS = (64, 1, 1, lambda a: number(64)), (4 * MAX_ROOM, 4, 4, lambda a: 4 * (a.count + 16))
below, at_most = lambda limit: lambda _, it: ULT(it, limit), lambda limit: lambda _, it: ULE(it, limit)
is_short = lambda _, it: ULE(resized(it), 12)


class MakeCode(Generic):
    whole = staticmethod(lambda a, lanes=16: a.size + lanes - 1 & -lanes)
    windows = {"counts": (2816, 4, 32, lambda a: 4 * MakeCode.whole(a))}
    windows |= dict.fromkeys(["lengths", "codes"], (1408, 2, 32, lambda a: 2 * MakeCode.whole(a)))
    writes, options = ["*lengths", "*codes"], {"variables": dict.fromkeys(["ideal", "more"], local(1408, 2))}

    def pre(self, s, a):
        fits = Or([And(a.limit == b, ULE(a.size, c)) for b, c in [(3, 4), (5, 18), (12, 256), (14, 704)]])
        facts = {"size": fits, "first": Or(a.size == 0, self.w.get(s, "*counts", 0) != 0)}
        return facts | self.w.all_(s, "*counts", self.whole(a), at_most(MANY))

    def lengths(self, s, a, count, is_long=lambda _: False):
        return self.w.all_(s, "*lengths", count, lambda at, it: order(If(is_long(at), number(2), 1), it, a.limit))

    def post(self, s, a, new, result):
        return self.lengths(s, a, a.size) | self.w.all_(s, "*codes", a.size)

    def cuts(self, a):
        w, lanes, enough = self.w, 2 * self.lanes, 8600
        whole, line = self.whole(a, lanes), "for (size_t i = 0; i < size; i += kLanes16)"
        steps = lambda s: self.steps(s, lanes, s["i"], wide(whole))

        def adding(s):
            total, rows = s.lanes("total", 4), LShR(resized(s["i"]), self.lanes.bit_length() - 1)
            facts = {"total": And(Or(rows == 0, total[0] != 0), *(ULE(it, rows * MANY) for it in total))}
            return self.steps(s, self.lanes, s["i"], 704) | facts

        def rating(s):
            facts = w.all_(s, "%ideal", s["i"], lambda _, it: resized(it, 16) >= -5000)
            return steps(s) | facts | w.all_(s, "%more", s["i"])

        def rounding(s):
            least_ = resized(LShR(s["i"], lanes.bit_length() - 1), 16) << resized(14 - a.limit, 16)
            facts = {"sum": Or(s["added"] < enough, And([it == least_ for it in s.lanes("sum", 2)]))}
            return steps(s) | facts | self.lengths(s, a, s["i"])

        def passes(s):
            facts = {"left": And(s["left"] >= 0, ULE(s["left"], s["before"])), "less": order(32, s["less"], 1 << 14)}
            facts["defined"] = Not(formula(s.value("left").poison))
            return facts | self.lengths(s, a, whole)

        def marked(s, end):
            first, next_ = s["first"], s["next"]
            is_next = lambda it: And(ULT(it - resized(first), 64), LShR(next_, wide(it) - first) & 1 == 1)
            facts = {"next": And(Not(formula(s.value("next").poison)), LShR(next_, end - first) == 0)}
            return passes(s) | facts | self.lengths(s, a, whole, is_next)

        marking = lambda s: self.steps(s, lanes, s["first"], s["i"], wide(whole)) | marked(s, s["i"])
        progress = lambda s: If(ULT(s["less"], 1 << 14), ~wide(s["less"]), wide(s["before"]))
        logarithm = lambda s: {"all": Or(a.size == 0, And([ULE(it, 8000) for it in s.lanes("all", 4)]))}
        stride = lambda s: s.offset("__begin2", s.pointer(s["__end2"]).part)
        return [
            Loop("i += kLanes)", adding, up("i"), defined=["total"]),
            Cut("auto least =", logarithm, forget={"all": 4}),
            NthLoop(line, rating, up("i"), defined=["least"], number=0),
            Loop(
                "stride : {",
                lambda s: {"below": ULE(wide(s["below"]), 48 * stride(s))},
                lambda s: ~stride(s),
                lambda s: [stride(s) == it for it in (0, 4, 8)],
                keeps_cases=True,
            ),
            NthLoop(line, steps, up("i"), defined=["sums"], number=1),
            Loop("added += kStep;", lambda s: {"added": And(-200 <= s["added"], s["added"] < enough)}, self.to_go),
            NthLoop(line, rounding, up("i"), defined=["sum"], number=2),
            Loop("less = std::min(", passes, progress, defined=["left", "before"]),
            Loop("first += 64)", lambda s: self.steps(s, 64, s["first"], 704, name="first") | passes(s), up("first")),
            Loop("std::min(first + 64, size)", marking, up("i")),
            Loop("next &= next - 1)", lambda s: marked(s, wide(whole)), down("next")),
            Loop("i < size; ++i)", lambda s: w.all_(s, "*codes", s["i"]), up("i"), defined=["seen"]),
            NthLoop(line, lambda s: steps(s) | w.all_(s, "*codes", a.size), up("i")),
        ]

    def to_go(self, s):
        return 10000 - s["added"]


class Writing(Generic):
    members, structs = list(WRITING), dict.fromkeys(["out", "writer"], WRITER)
    pointers, long = dict.fromkeys(["out.at", "writer.at"], "output"), ["out.bits", "writer.bits", "result"]
    # The argument.
    writer = "out"

    @property
    def sets(self):
        return [f"{self.writer}.{it}" for it in WRITER[2]]

    def flushed(self, writer, last, bits=7):
        facts = {"writer": And(ULE(writer.at, last), ULE(writer.count, bits))}
        return facts | {"output": ForAll(self.w.parts["output"], lambda at: ULE(at, wide(writer.at)))}

    def so_far(self, s, a, bytes_, bits=None):
        """`bits` is for the lowest six."""
        name = "writer" if self.writer == "out" else "*writer"
        at, _, count = s.lanes(name, 8)
        at, is_defined = s.offset(at, self.w.parts["output"]), Not(formula(s.value(name).poison))
        now = SimpleNamespace(at=resized(at), count=count if bits is None else count & 63)
        facts = {"defined": And(is_defined, ULT(at, 1 << 31))}
        return facts | self.flushed(now, vars(a)[self.writer].at + bytes_, 7 if bits is None else bits)

    def pre(self, s, a):
        has_space = order(self.most(a), self.most(a) + 8, self.w.space, 1 << 30)
        return {"space": has_space} | self.flushed(vars(a)[self.writer], self.w.space - self.most(a) - 8)

    def post(self, s, a, new, result):
        return self.flushed(vars(new)[self.writer], vars(a)[self.writer].at + self.most(a))


class WriteCode(Writing):
    windows = {"counts": (2816, 4, 32, lambda a: 4 * a.size), "codes": (5632, 8, 8, lambda a: 8 * a.size)}
    windows["extra_bits"] = 704, 1, 1, lambda a: a.size
    writes, longest, dead = ["*counts", "*codes", "output"], 14, ["<< 48) + lengths[i];", "for (size_t i = 0; i < used"]
    most = staticmethod(lambda a: a.size + 16)

    @property
    def options(self):
        arrays = {"keys": (2944, 4), "symbols": (1440, 2), "words": (1408, 2), "lengths": (1440, 2)}
        variables = {a: local(*b) for a, b in arrays.items()} | {"tokens": lambda: [Partial(0, 736, 0)]}
        return {"variables": variables, "opaque": ["kZeroRunsE"], "dead": [*self.dead, "extra_bits ?", ": 12,"]}

    def __init__(self, world, function):
        super().__init__(world, function)
        self.other = self.longest == 14 and WriteLiteralCode(world, function)

    def call(self, s, it, values):
        has_extra = s.pointer(self.named(values)["extra_bits"].term).region
        return Generic.call(self if has_extra else self.other, s, it, values)

    def extra(self, s, a):
        return self.w.all_(s, "*extra_bits", a.size, below(64))

    def codes(self, s, a):
        return self.w.all_(s, "*codes", a.size)

    def pre(self, s, a):
        facts = {"size": And(a.size & 31 == 0, order(32, a.size, 704), ULE(a.symbol_bits, 11))}
        return facts | super().pre(s, a) | self.extra(s, a) | self.w.all_(s, "*counts", a.size, at_most(MANY))

    def post(self, s, a, new, result):
        return super().post(s, a, new, result) | self.codes(s, a)

    def cuts(self, a):
        w, each = self.w, "for (size_t i = 0; i < used; ++i)"
        get, written = lambda s, it: w.get(s, "%symbols", resized(it)), lambda s, end: ForAll(s.slot("tokens"), end)
        counts = lambda s, holds=lambda *_: True: w.all_(
            s, "*counts", a.size, lambda a, b: And(ULE(b, MANY), holds(a, b))
        )

        def listed(s, end):
            rises = lambda at, it: And(ULT(it, resized(end)), Or(at == 0, ULT(get(s, at - 1), it)))
            facts = {"lowest": Or(s["used"] == 0, w.get(s, "*counts", get(s, number(0))) != 0)}
            return w.all_(s, "%symbols", s["used"], rises) | facts

        def listing(s):
            facts = self.steps(s, 32, s["used"], s["first"], wide(a.size), name="first")
            return facts | listed(s, s["first"]) | counts(s)

        def flattening(s):
            within = lambda it: it - resized(s["first"])
            is_known = lambda at, it: Or(UGE(within(at), 32), LShR(s["zeros"], within(at)) & 1 == 1, it != 0)
            return listed(s, s["first"]) | counts(s, is_known)

        def flat(s):
            sums = And(Not(formula(s.value("sums").poison)), *(ULE(it, MANY) for it in s.lanes("sums", 4)))
            return {"flat": And(ULT(s["flat"], 16), Or(s["flat"] == 0, sums))} | flattening(s)

        def appending(s):
            lowest = s["first"] + wide(
                sum(If(s["zeros"] & (2 << it) - 1 == (2 << it) - 1, number(1), 0) for it in range(32))
            )
            w.get(s, "*counts", resized(lowest))
            is_first = Or(s["used"] != 0, ULE(s["i"], lowest))
            facts = self.steps(s, 8, most(s["first"], s["used"]), s["i"], s["first"] + 32) | {"none": is_first}
            return facts | listed(s, s["i"])

        keys = lambda s, count: w.all_(s, "%keys", s[count], lambda at, it: And(ULE(it, MANY), Or(at != 0, it != 0)))
        is_in = lambda s: {"i": ULE(s["i"], s["used"])}
        simple = lambda s, done=0: self.so_far(s, a, 1 + 8 * (resized(s["length"]) - 1) + 2 * done)

        def describing(s):
            facts = {"count": order(s["count"], s["expected"], wide(a.size))}
            facts["next"] = Or(s["i"] == s["used"], ULE(s["expected"], wide(get(s, s["i"]))))
            return is_in(s) | facts | {"tokens": written(s, lambda at: ULT(at, s["count"]))}

        def running(s):
            i, run = s["i"], s["run"]
            facts = {"run": And(order(3, run, 86), ULE(i + run, s["used"]))}
            facts["last"] = get(s, i + run - 1) == get(s, i) + resized(run) - 1
            return facts | {"before": ULE(get(s, i), get(s, i + run - 2))}

        def tallying(s):
            facts = {"used": order(s["used"], s["symbol"], 18)} | keys(s, "used")
            return facts | w.all_(s, "%symbols", s["used"], below(18))

        def coded(s, has_some):
            lengths, codes = s.lanes("token_lengths", 1), s.lanes("token_codes", 8)
            facts = {"lengths": And([ULE(it, 5) for it in lengths]), "codes": And([ULE(it & 255, 8) for it in codes])}
            return facts | {"some": Implies(has_some, Or([it != 0 for it in lengths]))}

        def storing(s):
            is_late = UGT(s["i"], 9)
            bits = If(is_late, 4 * s["i"] - 33, 4 * s["i"] + 9)
            return {"i": ULE(s["i"], 18)} | self.so_far(s, a, If(is_late, number(6), 0), bits)

        tokens = dict(forget={"token_lengths": 1, "token_codes": 8}, defined=["token_lengths", "token_codes"])
        return [
            Loop("first += 32)", listing, up("first")),
            Loop("flat &= flat - 1)", flat, down("flat"), forget={"zeros": 4, "sums": 4}),
            Loop("i < first + 32;", appending, up("i"), lemmas=lambda s: appending(s) and {}),
            NthLoop(each, lambda s: is_in(s) | keys(s, "i"), up("i"), number=0),
            NthLoop(each, lambda s: self.codes(s, a), up("i"), number=1 + (self.longest == 12)),
            Loop("length < 4;", lambda s: {"length": order(1, s["length"], 4)} | simple(s), up("length")),
            NthLoop(each, lambda s: is_in(s) | simple(s, resized(s["i"])), up("i"), number=3),
            NthLoop(each, describing, up("i"), defined=["count", "expected", "previous"], number=4),
            Loop("while (run < 86", running, up("run")),
            Loop("symbol < 18;", tallying, up("symbol")),
            Loop("i += hn::Lanes(DU8()))", lambda s: self.steps(s, 4 * self.lanes), up("i"), defined=["same"]),
            NthLoop(each, lambda s: is_in(s) | coded(s, s["i"] != 0), up("i"), **tokens),
            Cut("const size_t skipped", lambda s: coded(s, s["used"] != 0), **tokens),
            Loop("i < stored;", lambda s: {"stored": ULE(s["stored"], 18)} | storing(s), up("i"), forget={"stored": 8}),
            Loop(
                "i += 6)",
                lambda s: {"i": ULE(s["i"], s["count"] + 5)} | self.so_far(s, a, 10 + resized(s["i"])),
                up("i"),
            ),
        ]


class WriteLiteralCode(WriteCode):
    """Without extra bits."""

    windows = {it: WriteCode.windows[it] for it in ("counts", "codes")}
    symbol, longest, cases, dead = (
        "WriteCode",
        12,
        [{"extra_bits": 0}],
        [">> extra_bits[", "} else {", WriteCode.dead[1]],
    )

    def extra(self, s, a):
        return {"literals": a.size == 256}

    def codes(self, s, a):
        return self.w.all_(s, "*codes", a.size, is_short)


class WriteFixedCode(Writing):
    instances, writer, writes, most = 2, "writer", ["*counts", "output"], staticmethod(lambda a: number(14))
    long = [*Writing.long, "fixed"]

    def __init__(self, world, function):
        self.symbols, self.slots = (64, 576) if "ILm64E" in function.name else (704, 704)
        self.windows = {"tokens": (4 * MAX_ROOM, 8, 8, lambda a: 8 * a.count)}
        self.windows["counts"] = 4 * self.slots, 4, 4, lambda a: number(4 * self.slots)
        super().__init__(world, function)
        field = lambda name, size: Value.of(BitVec(name, 8 * size))
        start = Value.join(field(f"size{it}", 4) + undefined(4) + field(f"bits{it}", 16) for it in range(2))
        end = 48 + 16 * self.symbols
        rest = [Hostile(a, b) for a, b in [(48, end), (end, end + 2816), (end + 2816, end + 3328)]]
        self.fixed = Region("fixed", Bytes(0, start), *rest, align=8)
        self.w.parts |= {it.name: it for it in self.fixed.parts}

    def any_value(self, s, name, size, variable):
        return Value.of(self.fixed.anchor) if name == "fixed" else super().any_value(s, name, size, variable)

    def are_short(self, s, address):
        return And([ULE(it, 96) for it in s.load(address, 48, 8).lanes(4)[::6]])

    def pre(self, s, a):
        facts = {"descriptions": self.are_short(s, Value.of(a.fixed)), "count": ULE(a.count, MAX_ROOM)}
        facts |= self.w.all_(s, "*tokens", a.count, lambda _, it: ULT(symbol(it), self.slots))
        return super().pre(s, a) | facts | self.w.all_(s, "*counts", number(self.slots), at_most(MANY))

    def post(self, s, a, new, result):
        return super().post(s, a, new, result) | self.w.all_(s, "*counts", number(self.slots), at_most(MANY))

    def proved(self, s, a, new, result):
        is_code = Or([result == it for it in (0, a.fixed + 48, a.fixed + 48 + 8 * self.symbols)])
        return self.post(s, a, new, result) | {"code": is_code}

    def call(self, s, it, values):
        all_ = s.load(values[0], self.fixed.high, 8)
        s.require("the tables are initialized", (all_[:4] + all_[8:28] + all_[32:]).poison is False)
        super().call(s, it, values)
        step, which = 8 * self.symbols, wide(s.fresh("which", 1))
        code = s.point(s.moved(s.moved(s.pointer(values[0].term), 48), step * which, step, 2))
        return Value.of(If(s.fresh("is_null", 1) == 1, 0, code.term))

    def cuts(self, a):
        return [Loop("i < count;", variant=up("i"), defined=["both", "fitted"])]


def rows():
    return [Partial(0, 512, 0)]


class Cluster(Generic):
    members, writes, windows = list(WRITING), ["by_context", "tallies", "*map"], {"map": MAP}

    @property
    def options(self):
        variables = dict.fromkeys(["totals", "own", "cost", "other"], local(256, 4))
        variables |= dict.fromkeys(["live", "group"], local(64, 1)) | dict.fromkeys(["all", "bits"], rows)
        return {"variables": variables | {"sums": lambda: [Pointers(8, self.w.parts["by_context"])]}}

    def counted(self, s):
        return self.w.all_(s, "by_context", number(16384))

    def pre(self, s, a):
        return {"trees": And(order(1, a.max_trees, 8), order(1, a.step, 7))} | self.counted(s)

    def post(self, s, a, new, result):
        facts = {"trees": order(1, result, 8)} | self.w.all_(s, "*map", number(64), below(result))
        return facts | self.w.all_(s, "tallies", 256 * result, at_most(MANY))

    def cuts(self, a):
        w, lanes, each = self.w, 2 * self.lanes, "for (size_t i = 0; i < live_count; ++i)"
        parts = lambda s: list(enumerate(s.value("Cluster.parts").split(1)))
        done = lambda name, end="i": lambda s: w.all_(s, f"%{name}", s[end])

        def finding(s):
            is_part = lambda it: And(Not(formula(it.poison)), it.term & lanes - 1 == 0)
            facts = self.steps(s, lanes, lanes * s["part_count"], s["i"], 256) | {"few": ULE(s["part_count"], 32)}
            facts["parts"] = And([Implies(ULT(at, s["part_count"]), is_part(it)) for at, it in parts(s)])
            return facts | {"all": ForAll(s.slot("all"), lambda at: ULT(at, 2 * s["i"]))}

        def living(s):
            count, context = resized(s["live_count"]), resized(s["context"])
            is_in = lambda it: Or(ULT(it, count), And(it == 0, context != 0))
            rises = lambda at, it: And(ULT(it, context), Or(at == 0, ULT(w.get(s, "%live", at - 1), it)))
            facts = {"count": order(s["live_count"], s["context"], 64)}
            return facts | w.all_(s, "%live", is_in, rises) | w.all_(s, "%totals", is_in)

        def bits(s, end):
            is_set = lambda at: Or([And(ULT(a, end), ULT(at - 2 * wide(b.term), 2 * lanes)) for a, b in parts(s)])
            return {"bits": ForAll(s.slot("Cluster.bits"), is_set)}

        def in_lambda(s):
            is_setting = "nonzero" in s.frame.values
            is_defined = Not(formula(s.value("nonzero" if is_setting else "sum").poison))
            return {"defined": is_defined} | (bits(s, s["i"]) if is_setting else {})

        grouped = lambda s: w.all_(s, "%group", number(64), below(8)) | done("cost", "live_count")(s)

        def merged(s):
            used, numbers, sums = s["used"], s.lanes("numbers", 1), s.slot("sums")
            facts = {"used": used == sum(If(it == 255, wide(number(0)), 1) for it in numbers)}
            facts["numbers"] = And([Or(it == 255, ULT(wide(it), used)) for it in numbers])
            is_row = lambda it: And(Not(formula(it.poison)), it.term & 511 == 0, ULT(it.term, 32768))
            facts["sums"] = ForAll(sums, lambda at: Implies(ULT(wide(at), 8 * used), is_row(sums.read(s, at))))
            facts["some"] = And(ULE(s["i"], s["live_count"]), Or(s["i"] == 0, used != 0))
            return facts | self.counted(s) | w.all_(s, "*map", number(64), below(most(resized(used), 1)))

        widening = lambda s: self.steps(s, self.lanes) | w.all_(s, "tallies", s["i"], at_most(MANY))
        return [
            Loop("i < 256;", finding, up("i"), forget={"parts": 1}),
            Loop("context < 64;", variant=up("context"), defined=["sum"]),
            NthLoop("context < 64;", living, up("context"), defined=["total"]),
            Loop("i < part_count;", variant=up("i"), defined=["sum"], within="Cluster"),
            Loops("i < part_count;", in_lambda, up("i"), within="operator()"),
            NthLoop(each, done("own"), up("i"), number=0),
            NthLoop(each, done("cost"), up("i"), number=1),
            Loop("trees < max_trees", lambda s: grouped(s) | done("own", "live_count")(s), up("trees")),
            Loop("i = 1; i < live_count", lambda s: {"seed": ULT(s["seed"], s["live_count"])}, up("i")),
            NthLoop(each, done("other"), up("i"), defined=["gain"], number=2),
            NthLoop(each, grouped, up("i"), number=3),
            NthLoop(each, merged, up("i"), forget={"numbers": 1}, defined=["numbers"]),
            Loop("j < part_count", self.counted, up("j")),
            Loop("i < 256 * used", widening, up("i")),
        ]


class WriteContextMap(Writing):
    writer, writes, windows, most = "writer", ["output"], {"map": MAP}, staticmethod(lambda a: number(500))
    options = {"variables": {"counts": local(128, 4), "tokens": local(512, 8), "codes": local(256, 8)}}

    def pre(self, s, a):
        return super().pre(s, a) | {"trees": order(2, a.trees, 8)} | self.w.all_(s, "*map", number(64), below(8))

    def cuts(self, a):
        def moving(s):
            facts = {"order": And([Or([it == tree for it in s.lanes("order", 1)]) for tree in range(8)])}
            facts |= {"i": order(s["count"], s["i"], 64)} | self.w.all_(s, "%tokens", s["count"])
            return facts | self.w.all_(s, "%counts", number(32), at_most(resized(s["count"])))

        return [
            Loop("i < 64;)", moving, up("i"), defined=["order"]),
            Loop("while (i + run", lambda s: {"run": order(1, s["run"], 64 - s["i"])}, up("run")),
            Loop("i < count;", lambda s: {"i": ULE(s["i"], 64)} | self.so_far(s, a, 50 + 7 * resized(s["i"])), up("i")),
        ]


class Counting(Cluster):
    windows, pointers, options = {"literals": LITERALS}, {"lut": "contexts"}, {}

    def literals(self, s, a, holds=lambda *_: True, done=None):
        is_done = lambda it: done is None or ULT(it, resized(done))
        return self.w.all_(s, "*literals", a.count, lambda at, it: Implies(is_done(at), holds(at, it)))

    def pre(self, s, a):
        return {"count": And(ULE(a.count, MAX_ROOM), ULE(getattr(a, "lut", number(0)), 512))} | self.literals(s, a)


class CountSomeByContext(Counting):
    writes = ["by_context"]

    def pre(self, s, a):
        return super().pre(s, a) | {"step": a.step != 0}

    def post(self, s, a, new, result):
        return self.counted(s)

    def cuts(self, a):
        return [Loop("i += step)", self.counted, up("i"))]


class CountByContext(Counting):
    writes, instances = ["by_context", "*literals"], 2

    @property
    def options(self):
        """ASSUMED: NEON and SSSE3 select bits with a mask, which is finer than what is tracked."""
        pick = lambda size, s, it, v: Value.join(b[1 - a % 2] for a, b in enumerate(zip(*(c.split(size) for c in v))))
        found = (re.match(r"_ZN3hwy\d+N_[NS]\w+?L?7OddEvenI([ht])", it) for it in self.function.module.bodies)
        return {"contracts": {it.string: partial(pick, " ht".index(it[1])) for it in found if it}}

    def post(self, s, a, new, result):
        return self.counted(s) | self.literals(s, a)

    def cuts(self, a):
        outer = lambda s: self.steps(s, 512, name="done") | self.post(s, a, None, None)
        is_index = lambda s: lambda at, it: Or(ULT(at, resized(s["done"])), ULT(it, 16384))
        replacing = lambda s: self.steps(s, 2 * self.lanes, s["i"], MANY) | self.literals(s, a, is_index(s), s["i"])
        return [
            Loop("done += 512)", outer, up("done")),
            Loop("i += 2 * kLanes)", replacing, up("i")),
            Loop("i < end; ++i)", lambda s: {"i": UGE(s["i"], s["done"])} | self.counted(s), up("i")),
        ]


class CountByUtf8(Counting):
    writes, windows = ["tallies", "*literals", "*map"], Counting.windows | {"map": MAP}

    def post(self, s, a, new, result):
        return {"three": result == 3} | super().post(s, a, new, result) | self.literals(s, a, below(768))

    def cuts(self, a):
        def invariant(s):
            facts = {"i": ULE(s["i"], s["count"])} | self.literals(s, a, below(768), s["i"])
            return facts | self.w.all_(s, "tallies", number(768), at_most(resized(s["i"])))

        return [Loop("i < count;", invariant, up("i"))]


class Regroup(Counting):
    writes, windows = ["*literals"], CountByUtf8.windows

    def pre(self, s, a):
        facts = {"trees": order(1, a.tree_count, 8)} | self.w.all_(s, "*map", number(64), below(a.tree_count))
        return super().pre(s, a) | facts

    def post(self, s, a, new, result):
        return self.literals(s, a, below(256 * a.tree_count))

    def cuts(self, a):
        invariant = lambda s: {"i": ULE(s["i"], MANY)} | self.literals(s, a, below(256 * a.tree_count), s["i"])
        return [Loop("i < count;", invariant, up("i"))]


class Count(Counting):
    writes = ["tallies", "*literals"]

    def post(self, s, a, new, result):
        return self.literals(s, a, below(256)) | self.w.all_(s, "tallies", number(256), at_most(MANY))

    def cuts(self, a):
        w, each = self.w, 60000
        tallies = lambda s, limit: w.all_(s, "tallies", s["mask"] + 1, lambda at, it: ULE(it, limit(at)))

        def bytes_(s, end):
            facts = {"most": And([ULE(it, 255) for it in s.lanes("most", 4)])} | self.literals(s, a, below(256), end)
            return facts | w.all_(s, "*literals", If(a.count == 0, 0, a.count + 8), title=" and more")

        sampled = lambda s: {"i": ULE(s["i"], s["count"] + 29)} | tallies(s, lambda _: resized(s["i"]))
        outer = lambda s: self.steps(s, 512, s["done"], MANY, name="done") | bytes_(s, s["done"]) | sampled(s)
        inner = lambda s: self.steps(s, self.lanes, s["done"], s["j"], MANY, name="j") | bytes_(s, s["j"])
        rest = lambda s: {"i": order(s["count"] & -8, s["i"], s["count"])} | tallies(s, lambda _: 40 + resized(s["i"]))

        def folding(s):
            is_done = lambda it: UGE(it + 256, resized(s["i"]) + self.lanes)
            facts = self.steps(s, self.lanes, 256 - self.lanes, s["i"], s["mask"])
            return facts | tallies(s, lambda it: If(is_done(it), each * (4 - LShR(it, 8)), each))

        doubling = lambda s: tallies(s, lambda it: If(ULT(wide(it), s["i"]), number(MANY), 4 * each))
        return [
            Loop("done += 512)", outer, up("done"), defined=["least", "most"]),
            Loop("j += kLanes)", inner, up("j"), defined=["least", "most"]),
            Loop("i += step)", sampled, up("i")),
            Loop("count / 8 * 8;", rest, up("i")),
            Loop("i -= kLanes)", folding, down("i")),
            Loop("i <= last;", doubling, up("i")),
        ]


class CountBeyondAscii(Counting):
    writes = []

    def post(self, s, a, new, result):
        return {}

    def cuts(self, a):
        return [Loop("i += kLanes)", lambda s: self.steps(s, self.lanes), up("i"), defined=["sum"])]


def packed(w, s, name, count):
    """Where the codes end."""
    end = lambda it: If(it == 0, 0, w.get(s, name, it - 1))
    facts = w.all_(s, name, count, lambda at, it: And(order(end(at), it, end(at) + 12), ULE(it, 12 * at + 12)))
    return facts | {"packed": ForAll(w.parts["packed"], lambda at: ULT(at, wide(LShR(end(count), 3) + 8)))}


class Pack(Counting):
    writes, pointers = ["*literals", "packed"], {"codes": "literal_codes", "packed": "packed"}

    def pending(self, s, a, done):
        is_in = lambda it: And(UGE(it, done), ULT(it, a.count + 3), a.count != 0)
        return self.w.all_(s, "*literals", is_in, below(256 * a.tree_count), " to do")

    def pre(self, s, a):
        facts = {"known": And(a.codes == 0, a.packed == 0, ULE(a.count, self.w.room - 40), ULE(a.tree_count, 8))}
        return facts | self.pending(s, a, 0) | self.w.all_(s, "literal_codes", 256 * a.tree_count, is_short)

    def post(self, s, a, new, result):
        return packed(self.w, s, "*literals", a.count)

    def cuts(self, a):
        def invariant(s):
            i = resized(s["i"])
            facts = self.steps(s, 4, s["i"], s["count"] + 3) | packed(self.w, s, "*literals", i) | self.pending(s, a, i)
            facts["end"] = And(s["end"] == If(i == 0, 0, self.w.get(s, "*literals", i - 1)), ULE(s["end"], 12 * i))
            facts["last"] = Or(ULT(i, a.count), i == 0, ULE(self.w.get(s, "*literals", a.count - 1), s["end"]))
            return facts | {"packed": ForAll(self.w.parts["packed"], lambda at: ULE(at, wide(LShR(s["end"], 3))))}

        return [Loop("i += 4)", invariant, up("i"), defined=["bits", "end"])]


class Commands(Writing):
    writes, reached, windows = ["output"], ["state"], {"command_codes": (5632, 8, 8, lambda a: number(5632))}
    most = staticmethod(lambda a: 14 * a.count + 2 * a.state.settled_literals)

    def pre(self, s, a):
        w, state = self.w, a.state
        facts = {"count": And(a.count == state.settled_commands, ULE(a.count, LShR(w.room, 1)))}
        facts["room"] = ULE(state.settled_literals, w.room - 40)
        facts["ends"] = w.gathered(s, state, a.count, state.settled_literals)["literal_ends"]
        facts |= w.coded(s, state, a.count) | w.all_(s, "*command_codes", number(704))
        return facts | super().pre(s, a) | w.all_(s, "distance_codes", lambda it: w.is_code(state, it))

    def done(self, s):
        """How many literals."""
        return If(s["i"] == 0, 0, self.w.get(s, "literal_ends", resized(s["i"]) - 1))

    def writing(self, s, a):
        facts = {"i": ULE(s["i"], s["count"]), "done": ULE(self.done(s), a.state.settled_literals)}
        return facts | self.so_far(s, a, 14 * resized(s["i"]) + 2 * self.done(s))


class WriteCommands(Commands):
    def pre(self, s, a):
        facts = {"start": self.w.has(s, "literals", -1, lambda it: it == 0)}
        return super().pre(s, a) | facts | packed(self.w, s, "literals", a.state.settled_literals)

    def cuts(self, a):
        w, end = self.w, lambda s, it: self.w.get(s, "literals", it - 1)

        def distant(s):
            first, last, from_ = self.done(s), w.get(s, "literal_ends", resized(s["i"])), resized(s["from"])
            by_induction(s, first, last, lambda s, it: order(from_, end(s, it), from_ + 12 * (it - first)))
            by_induction(s, last, a.state.settled_literals, lambda s, it: ULE(resized(s["to"]), end(s, it)))
            return {"began": s["from"]}

        def copying(s):
            bytes_ = 14 * resized(s["i"]) + 2 * self.done(s) + 7 + resized(LShR(s["from"] - s["began"], 3))
            return {"from": order(s["began"], s["from"], s["to"])} | self.so_far(s, a, bytes_)

        outer = lambda s: self.writing(s, a) | {
            "from": And(s["from"] == wide(end(s, self.done(s))), ULE(s["from"], 1 << 20))
        }
        return [
            Loop("i < count;", outer, up("i"), defined=["from"]),
            Note("writer.Add(command +", note=distant),
            Loop("from += 48)", copying, up("from")),
        ]


class WriteLongInserts(Commands):
    def pre(self, s, a):
        facts = {"trees": ULE(a.tree_count, 8)} | self.w.all_(s, "literal_codes", 256 * a.tree_count, is_short)
        facts |= self.w.all_(s, "literals", a.state.settled_literals, below(256 * a.tree_count), " have codes")
        return super().pre(s, a) | facts

    def cuts(self, a):
        at = lambda s, name: s.offset(name, self.w.parts["literals"])

        def inner(s):
            facts = {"literal": And(at(s, "literal") & 3 == 0, order(32, at(s, "literal"), at(s, "end")))}
            return facts | self.so_far(s, a, 14 * resized(s["i"]) + 7 + resized(LShR(at(s, "literal") - 32, 1)))

        outer = lambda s: self.writing(s, a) | {"literal": at(s, "literal") == 32 + 4 * wide(self.done(s))}
        return [
            Loop("i < count;", outer, up("i"), defined=["others", "literal"]),
            Loop("literal += 4)", inner, lambda s: ~at(s, "literal"), defined=["literal"]),
        ]


class Write(Writing):
    structs, long = {"writer": WRITER}, ["writer.bits", "out", "position", "length", "result"]
    writes = [*WRITING, "literals", "packed", "counts", "output"]
    sets = ["state.had_contexts", "state.literal_cost", "tree_count"]
    options = {"variables": {"map": local(64, 1), "distance_bits": local(576, 1)}}

    def any_value(self, s, name, size, variable):
        if name == "out":
            return Value.of(self.w.parts["output"].region.anchor - LShR(BitVec("given position in full", 64), 3))
        return super().any_value(s, name, size, variable)

    def ready(self, state):
        return SimpleNamespace(**vars(state) | {"is_ready": number(1)})

    def pre(self, s, a):
        w, state = self.w, a.state
        facts = {"out": a.out + LShR(a.position, 3) == w.parts["output"].region.anchor}
        facts["space"] = order(14 * state.settled_commands + 2 * state.settled_literals + 4096, w.space, 1 << 30)
        facts |= {"some": state.settled_commands != 0, "output": ForAll(w.parts["output"], lambda at: at == 0)}
        return w.symbols(s, self.ready(state)) | facts | w.far_enough()

    def finished(self, a, result):
        last = LShR(result - (a.position & -8), 3)
        return {
            "end": ULT(last, wide(self.w.space)),
            "output": ForAll(self.w.parts["output"], lambda at: ULE(at, last)),
        }

    def rest(self, s, state, skipped=0):
        """What comes after the meta-block."""
        now, settled, first = state.now_commands, state.settled_commands, state.settled_literals + skipped
        facts = self.w.counted(s, state, (BoolVal(False), lambda it: it), (now != settled, lambda _: now - settled))
        is_in = lambda it: And(UGE(it, first), ULT(it, state.now_literals))
        return facts | self.w.all_(s, "literals", is_in, title=" after")

    def post(self, s, a, new, result):
        return self.finished(a, result) | self.rest(s, a.state)

    def cuts(self, a):
        w, state, start = self.w, a.state, SimpleNamespace(out=SimpleNamespace(at=number(0)))
        slots = w.of_kind("distance_symbols", state) + 31 & -32

        def counted(s):
            trees = resized(s["trees"])
            facts = {"trees": order(1, s["trees"], 8)} | w.all_(s, "tallies", 256 * trees, at_most(MANY))
            facts |= provided(trees != 1, w.all_(s, "%map", number(64), below(8)))
            facts["literals after"] = self.rest(s, state, 16)["literals after"]
            return facts | w.all_(s, "literals", state.settled_literals, below(256 * trees))

        def coding(s):
            tree, trees = resized(s["tree"]), resized(s["trees"])
            facts = {"tree": ULE(s["tree"], s["trees"])} | w.all_(s, "literal_codes", 256 * tree, is_short)
            facts |= w.all_(s, "tallies", lambda it: order(256 * tree, it, 256 * trees - 1), at_most(MANY))
            return facts | self.so_far(s, start, 504 + 272 * tree)

        extra = lambda s: {"i": ULE(s["i"], 576)} | w.all_(s, "%distance_bits", most(s["i"], 136), below(64))

        def coded(s):
            facts = w.all_(s, "distance_codes", slots) | {"counts": self.rest(s, state)["counts"]}
            return facts | self.so_far(s, start, 4088)

        written = lambda s: self.so_far(s, start, w.space - 8) | self.rest(s, state, 16)
        trees = lambda s: {"tree_count": resized(s["trees"])}
        return [
            Note("Regroup(map", note=trees),
            Cut("state.had_contexts = trees", counted, note=trees),
            Loop("tree < trees", coding, up("tree")),
            Loop("i < slots;", extra, up("i")),
            Cut("[kNoDistance] =", coded),
            Cut("if (count > 256)", written),
        ]


class BrotliQuickWrite(Write):
    writes, options = [*Write.writes, *SYMBOLS], {}
    sets = [*Write.sets, *(f"state.{a}_{b}" for a in ("now", "settled") for b in ("commands", "literals"))]
    sets += ["state.settled_bits"]

    def post(self, s, a, new, result):
        old, new = a.state, new.state
        is_less = lambda it: vars(new)[f"now_{it}"] == vars(old)[f"now_{it}"] - vars(old)[f"settled_{it}"]
        facts = {"less": And(is_less("commands"), is_less("literals"), new.settled_commands == 0)}
        return self.finished(a, result) | facts | self.w.symbols(s, new)

    def cuts(self, a):
        w, old = self.w, a.state

        def moving(s):
            i, first, less = resized(s["i"]), old.settled_commands, old.settled_literals
            get = lambda it: w.get(s, "literal_ends", it)
            is_new = lambda at, it: order(If(at == 0, 0, get(at - 1)), it, old.now_literals - less)
            before = lambda at: If(at == i + first, If(i == 0, 0, get(i - 1)) + less, get(at - 1))
            is_old = lambda at, it: And(order(before(at), it, old.now_literals), UGE(it, less))
            facts = {"i": ULE(s["i"], wide(old.now_commands - first))} | w.all_(s, "literal_ends", i, is_new)
            return facts | w.all_(
                s, "literal_ends", lambda it: order(i + first, it, old.now_commands - 1), is_old, " left"
            )

        return [
            Cut("state.now.commands -=", lambda s: self.finished(a, s["position"]) | self.rest(s, old)),
            Loop("i < state.now.commands", moving, up("i")),
        ]


STEPS = [MakeCode, WriteLiteralCode, WriteCode, WriteFixedCode, Cluster, WriteContextMap, CountSomeByContext]
STEPS += [CountByContext, CountByUtf8, Regroup, Count, CountBeyondAscii, Pack, WriteCommands, WriteLongInserts]
STEPS += [Write, BrotliQuickWrite]
