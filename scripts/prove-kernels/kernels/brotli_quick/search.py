"""What looks for matches in `src/jsc/bindings/highway_brotli_quick.cpp`."""

from functools import partial
from operator import eq
from types import SimpleNamespace

from z3 import And, Extract, If, Implies, LShR, Not, Or, UGE, ULE, ULT, simplify

from prover.ir.assembly import Block
from prover.ir.engine import Cut, Loop, Note, NthLoop
from prover.ir.memory import ForAll, Partial
from prover.ir.staged import resized
from prover.values import Value, formula

from .world import CHUNK, PATH_END, ROUNDS, TABLES, WORD, Step, down, least, local, number, order
from .world import PATHS, PICKS, SCRATCH, SOURCE, overlapping, provided, signed, up, wide

WALKERS = ["chunk", "limit", *(f"{a}{b}" for a in ("bounds", "rounds") for b in range(6)), "state", "scratch"]
WALKERS += ["dictionary_end"]
spare = lambda bits: wide((1 << bits) + 31) << 34


class MatchEnd(Step):
    def pre(self, s, a):
        is_small = And([ULT(it, WORD) for it in (a.bytes, a.at, a.limit)])
        is_in = And(ULE(a.distance, a.bytes + a.at), order(31, self.w.size), ULE(a.bytes + a.limit, self.w.size - 31))
        return {"small": is_small, "range": Implies(ULT(a.at, a.limit), is_in)}

    def post(self, s, a, new, result):
        return {"end": order(least(a.at, a.limit), result, a.limit)}

    def cuts(self, a):
        return [Loop("while (at < limit)", lambda s: {"at": order(wide(a.at), s["at"], WORD + 32)}, up("at"))]


class Indexing(Step):
    def pre(self, s, a):
        return self.chunk(a.at, a.length) | self.w.tables(a, a.state)

    def chunk(self, at, length):
        return {"chunk": And(order(32, at, self.w.size), order(1, length, CHUNK), ULE(at + length + 80, self.w.size))}

    def is_source(self, chunk):
        return lambda at, it: And(ULE(at - it, self.w.reach), ULE(at - it, chunk + at - 31))

    def sources(self, s, chunk, count):
        return self.w.all_(s, "sources", count, self.is_source(chunk))

    def indexed(self, s, chunk, count):
        return self.sources(s, chunk, count) | self.w.all_(s, "valid", count)

    def items(self, s, chunk, length, count):
        def holds(it):
            at = self.w.get(s, "starts", it)
            is_item = And(ULE(at, length + 14), self.is_source(chunk)(at, self.w.get(s, "sources", it)))
            return Implies(ULT(it, resized(count)), And(self.w.have(s, "starts sources", it), is_item))

        return self.w.each(s, "starts sources", holds, " listed")

    def count(self, s):
        return resized(self.w.get(s, "listed", 0))

    def listed(self, s, chunk, length):
        return {"listed": self.w.has(s, "listed", 0, lambda it: ULE(it, 2048))} | self.items(
            s, chunk, length, self.count(s)
        )

    def is_pair(self, a, table, it):
        bits = self.w.array("table_bits")[table]
        return Or(Extract(63, 32, it) & ~((4 << least(a.state.table_bits, bits)) - 4) == 0, it == spare(bits))

    def picked(self, s, base, length, count, past=62):
        return self.w.all_(s, "picks", lambda it: ULT(it - 16, count), lambda _, it: ULE(it - base, length + past))

    def swapped(self, s, base, length, count, past=62, more=8):
        steps = self.w.all_(s, "steps", lambda it: ULT(it - 16, count))
        return self.picked(s, base, length, count + more, past) | steps

    def filtered(self, s, chunk, length, count):
        def holds(it):
            here, there = self.w.get(s, "here", it), self.w.get(s, "there", it)
            is_near = And(ULE(here, length), ULE(here - there, least(self.w.reach, chunk + here - 16)))
            return Implies(ULT(it, resized(count)), And(self.w.have(s, "here there", it), is_near))

        return self.w.each(s, "here there", holds)

    def looked_up(self, s, state, is_barren, chunk, length):
        """By `IndexAll()`."""
        is_sparse, is_few = self.w.is_sparse(state), self.w.has(s, "listed", 0, lambda it: ULE(it, PICKS))
        facts = provided(is_sparse, {"kept": is_few} | self.filtered(s, chunk, length, self.count(s)))
        facts |= provided(And(Not(is_sparse), is_barren), self.listed(s, chunk, length))
        return facts | provided(Not(Or(is_sparse, is_barren)), self.indexed(s, chunk, length))


class Index(Indexing):
    members, writes, instances = ["sources"], ["sources", "valid", *TABLES[3:]], 3

    @property
    def options(self):
        dead = ["- third)", "Add(more,", "- second)", "best = t ?"][: [4, 2, 0][self.template[0] - 1]]
        return {"variables": {"pairs": local(1024 * self.template[0], 8)}, "dead": dead}

    def pre(self, s, a):
        return super().pre(s, a) | {"count": UGE(self.w.table_count, self.template[0])}

    def post(self, s, a, new, result):
        return self.indexed(s, a.at, a.length)

    def cuts(self, a):
        def up_to(s, at, known=self.indexed):
            relative = And([it == at + lane for lane, it in enumerate(s.lanes("relative", 4))])
            return {"relative": relative} | known(s, a.at, at)

        def pairs(s, count):
            holds = lambda at, it: And(
                [Implies(LShR(at, 7) == table, self.is_pair(a, table, it)) for table in range(self.template[0])]
            )
            return self.w.all_(s, "%pairs", lambda it: ULT(it & 127, resized(count)), holds)

        steps = self.steps
        batches = lambda s: {"done": And(s["done"] & 31 == 0, ULE(s["done"], CHUNK))} | up_to(s, resized(s["done"]))
        run = lambda s: steps(s, self.lanes, s["done"], s["i"], s["done"] + 128) | up_to(
            s, resized(s["i"]), self.sources
        )
        hashing = lambda s: steps(s, 8, s["i"], s["count"]) | pairs(s, s["i"])
        looking = lambda s: steps(s, 4 * self.lanes, s["i"], s["count"]) | up_to(s, resized(s["done"] + s["i"]))
        return [
            Loop("done < length; done += count)", batches, up("done")),
            Loop("i += kLanes, relative += step)", run, up("i")),
            Loop("i += 8, position +=", hashing, up("i")),
            Loop("i = length - done; i < count", lambda s: pairs(s, s["count"]), up("i")),
            Loop("i += 4 * kLanes)", looking, up("i")),
        ]


class IndexSome(Indexing):
    members, sets = ["sources", "pairs", "ranks", "choices"], ["state.favorite", "state.trust"]
    writes, options = [*members, "previous", "distances", "starts", "listed", "tables0"], {"opaque": ["kLast", "kRest"]}

    def post(self, s, a, new, result):
        return self.listed(s, a.at, a.length)

    def cuts(self, a):
        w, lanes, start, groups = self.w, self.lanes, resized(a.input.base) + a.at, LShR(a.length + 7, 3)
        choices = lambda s, count: w.all_(s, "choices", count, lambda _, it: it & it << 1 == 0)
        ranking = lambda s: {"i": And(ULE(s["i"] + 16, CHUNK + 64), s["i"] + 16 & 4 * lanes - 1 == 0)} | w.written(
            "ranks", 16, 32 + s["i"]
        )
        choosing = lambda s: self.steps(s, 4 * lanes, s["i"], CHUNK) | choices(s, LShR(s["i"], 3))
        is_group = lambda _, it: ULE(it, groups)

        def chosen(s):
            is_empty = lambda at, it: Or(ULT(at, groups), it == 0)
            return choices(s, groups + 8) | w.all_(s, "choices", groups + 8, is_empty, " after")

        def grouping(s):
            facts = self.steps(s, 8, s["group_count"], least(s["i"], wide(groups)), s["i"], 512)
            return facts | w.all_(s, "previous", s["group_count"], is_group)

        def is_pair(count):
            is_near = lambda it: And(self.is_pair(a, 0, it), ULE(resized(it) - start & CHUNK - 1, a.length + 14))
            return lambda at, it: If(ULT(at, count), is_near(it), it == spare(w.table_bits0))

        def hashing(s):
            count = resized(s["count"])
            facts = self.steps(s, lanes // 4, s["i"], 512) | {"count": ULE(s["count"], 4 * s["i"])}
            return facts | w.all_(s, "pairs", count, is_pair(count))

        def padded(s):
            return {"count": ULE(s["count"], 2048)} | w.all_(
                s, "pairs", s["count"] + lanes, is_pair(resized(s["count"]))
            )

        def unused(s, end):
            return w.all_(s, "distances", end, lambda at, it: Or(ULT(at, resized(s["count"])), it == 0))

        whole = lambda s: s["count"] + lanes - 1 & -lanes
        exchanging = lambda s: self.steps(s, lanes, s["i"], whole(s)) | unused(s, s["i"])
        preferring = lambda s: {"i": ULE(s["i"], s["count"])} | unused(s, whole(s))
        inner = lambda s: {"i": order(s["began"], s["i"], s["end"])} | unused(s, whole(s))
        listing = lambda s: self.steps(s, lanes, s["found"], s["i"], 2048) | self.items(s, a.at, a.length, s["found"])
        return [
            Loop("ptrdiff_t i = -16", ranking, lambda s: CHUNK + 64 - s["i"]),
            Loop("i < length; i += hn::Lanes(d8))", choosing, up("i")),
            Cut("uint16_t* const groups", chosen),
            Loop("i < all; i += 8)", grouping, up("i")),
            Loop("i < group_count;", hashing, up("i"), defined=["count"]),
            Cut("uint32_t* const table", padded),
            Loop("i < count; i += kLanes)", exchanging, up("i")),
            Loop("state.favorite *= !!", preferring, up("i"), note=lambda s: {"began": s["i"]}),
            Loop("i < end; ++i)", inner, up("i")),
            NthLoop("i < count; i += kLanes)", listing, up("i")),
        ]


class FindLandmarks(Indexing):
    writes, sets = ["landmarks"], ["state.favorite", "state.trust", "state.leniency"]

    def pre(self, s, a):
        return super().pre(s, a) | {"some": self.w.landmark_bits != 0}

    def cuts(self, a):
        in_batch = lambda s: {"found": ULT(s["found"] - s["i"], 128)}
        is_in = lambda s: {"i": order(wide(a.at), s["i"], wide(a.at + a.length))}
        return [Loop("i += kBatch)", is_in, up("i")), Cut("const uint8_t* const span", in_batch, forget={"found": 8})]


class Pick(Indexing):
    members, writes, instances = ["picks", "steps", "here", "there"], ["picks"], 4

    def pre(self, s, a):
        return self.chunk(a.chunk, a.length) | {"base": ULT(a.base, WORD)}

    def post(self, s, a, new, result):
        return {"count": ULE(result, PICKS)} | self.picked(s, a.base, a.length, result)

    def cuts(self, a):
        picks, is_arm = self.w.parts["picks"], "NEON" in self.function.name
        written = lambda s: s.offset("Pick.to", picks) - picks.start - 64
        done = lambda s: s.offset("Pick.at", self.w.parts["bytes"]) - wide(a.chunk) + self.template[0]

        def listed(s, most):
            facts = {"to": And(written(s) & 3 == 0, ULE(written(s), most))}
            return facts | self.picked(s, a.base, a.length, resized(LShR(written(s), 2)))

        def picking(s):
            step = 64 if is_arm else 4 * self.lanes
            facts = {"done": And(done(s) & step - 1 == 0, ULT(done(s), wide(a.length) + step))}
            facts["before"] = And([it == a.base - 1 + resized(done(s)) for it in s.lanes("before", 4)])
            if not is_arm:
                is_near, signs = lambda it: ULE(it - a.base, a.length + 62), s.lanes("signs", 4)
                facts["waiting"] = And([Or(b >= 0, is_near(a)) for a, b in zip(s.lanes("waiting", 4), signs)])
                order_, count = s.lanes("kept", 4)[: self.lanes], s.lanes("kept", 8)[self.lanes // 2]
                index = lambda it: it if self.lanes == 8 else it * 0x04040404 + 0x03020100
                is_good = lambda it: Or([And(it == index(a), is_near(b)) for a, b in enumerate(s.lanes("pending", 4))])
                facts["count"] = ULE(count, self.lanes)
                facts["kept"] = And([Or(ULE(count, a), is_good(b)) for a, b in enumerate(order_)])
            return facts | listed(s, 2 * done(s))

        numbers = lambda s: {"numbers": And([ULE(it, 64) for it in s.lanes("numbers", 1)])}
        return [
            Loop("at < end; at +=", picking, lambda s: ~done(s)),
            *[Cut("const uint64x2_t bits", numbers, forget={"numbers": 1})] * is_arm,
            Loop("while (to != picks", lambda s: listed(s, 4 * PICKS), written),
        ]


class PickAny(Pick):
    instances = 1

    def pre(self, s, a):
        return {"range": And(ULT(a.base, WORD), ULE(a.length, CHUNK), order(4, a.bits, 7))}

    def cuts(self, a):
        return [Loop("i < length >> bits", lambda s: self.picked(s, a.base, a.length, s["i"]), up("i"))]


class Swap(Indexing):
    members, writes, pointers = Pick.members, ["picks", "steps", "tables0"], {"table": "tables0"}

    def whole(self, a):
        is_ready = And(UGE(a.tables0, (4 << self.w.table_bits0) + 128), vars(a)["special tables0"] != 0)
        return {"whole": And(self.w.radius != 0, is_ready, order(3, a.gram, 8))}

    def pre(self, s, a):
        facts = {"known": And(a.table == 0, a.bits == self.w.table_bits0, ULT(a.base, WORD), ULE(a.count, PICKS))}
        return facts | self.chunk(a.chunk, a.chunk_size) | self.whole(a) | self.picked(s, a.base, a.chunk_size, a.count)

    def post(self, s, a, new, result):
        return self.swapped(s, a.base, a.chunk_size, a.count)

    def cuts(self, a):
        picks = self.w.parts["picks"]
        done = lambda s: s.offset("at", picks) - picks.start - 64

        def invariant(s):
            facts = {"done": And(done(s) & 15 == 0, ULE(done(s), 4 * wide(a.count)))}
            facts["next"] = And([ULT(it, (1 << 48) + (1 << 32)) for it in s.lanes("next", 8)])
            return facts | self.w.all_(s, "steps", lambda it: ULT(it - 16, resized(LShR(done(s), 2))))

        return [
            Cut("uint64_t next[4]", lambda s: self.picked(s, a.base, a.chunk_size, a.count + 8)),
            Loop("at != end;", invariant, lambda s: ~done(s), defined=["next"]),
        ]


class TryRuns(Indexing):
    members = writes = Pick.members

    def pre(self, s, a):
        facts = {"count": ULE(a.count, PICKS)} | self.chunk(a.chunk, a.chunk_size)
        return facts | self.swapped(s, a.base, a.chunk_size, a.count)

    def post(self, s, a, new, result):
        return {"count": ULE(result, PICKS)} | self.swapped(s, a.base, a.chunk_size, result, 63)

    def cuts(self, a):
        def copied(s):
            is_near = lambda _, it: ULE(it - a.base, a.chunk_size + 62)
            return self.w.all_(s, "here", s["k"], is_near) | self.w.all_(s, "there", s["k"])

        def invariant(s):
            facts = {"i": ULE(s["i"], s["count"]), "to": ULE(s["to"], s["i"] + PICKS - s["count"])}
            return facts | self.swapped(s, a.base, a.chunk_size, resized(s["to"]), 63, 0)

        return [Loop("k < count;", copied, up("k")), Loop("i < count;", invariant, up("i"), defined=["last"])]


class Filter(Indexing):
    members = writes = Pick.members

    def pre(self, s, a):
        facts = {"count": And(ULE(a.count, PICKS), Or(self.w.radius != 0, self.w.dictionary_end != 0))}
        return facts | self.chunk(a.at, a.length) | self.swapped(s, a.base, a.length, a.count, 63)

    def post(self, s, a, new, result):
        return {"count": ULE(result, PICKS)} | self.filtered(s, a.at, a.length, result)

    def cuts(self, a):
        def invariant(s):
            written = s.offset("out", self.w.parts["here"]) - self.w.parts["here"].start
            facts = {"out": And(written & 3 == 0, ULE(written, 4 * s["i"] - 64))}
            facts |= self.steps(s, self.lanes, 16, s["i"], PICKS + 16)
            return facts | self.filtered(s, a.at, a.length, LShR(written, 2))

        return [Loop("i += kLanes)", invariant, up("i"), defined=["out"])]


class Compare(Indexing):
    members, writes = Pick.members, ["here", "there", "starts", "ends"]

    def pre(self, s, a):
        facts = {"count": ULE(a.count, PICKS)} | self.chunk(a.chunk, a.chunk_size)
        return facts | self.filtered(s, a.chunk, a.chunk_size, a.count)

    def compared(self, s, first, end):
        is_in, is_small = lambda it: And(ULE(first, it - 16), ULT(it - 16, end)), lambda _, it: ULT(it, 256)
        return self.w.all_(s, "starts", is_in, is_small, " to do") | self.w.all_(s, "ends", is_in, is_small, " to do")

    def post(self, s, a, new, result):
        return self.filtered(s, a.chunk, a.chunk_size, a.count) | self.compared(s, 0, a.count)

    def cuts(self, a):
        name, step = ("i", 8) if "NEON" in self.function.name else ("first", 4)
        invariant = lambda s: self.steps(s, step, s[name], PICKS, name=name) | self.compared(s, 0, resized(s[name]))
        return [
            Cut("= [&](size_t i)", lambda s: self.filtered(s, a.chunk, a.chunk_size, a.count + 8), within="Compare"),
            Loop(f"{name} < count;", invariant, up(name), defined=["next"] * (step == 4)),
        ]


class StartTables(Step):
    writes = [it for it in TABLES if it not in ("prepared", "seams")]
    sets = ["state.table_bits", "state.flags", *writes, *(f"special {it}" for it in writes)]

    def post(self, s, a, new, result):
        return self.w.tables(new, new.state) | {"flags": new.state.flags | 8 == a.state.flags | 8}


class IndexAll(Indexing):
    members, writes = Pick.members, [*Index.writes, *IndexSome.writes, *Pick.members, "landmarks"]
    sets = [*FindLandmarks.sets, *StartTables.sets, "state.indexed", "chunk_size"]

    def pre(self, s, a):
        tables = And(*self.w.tables(a, a.state).values())
        return self.chunk(a.at, a.length) | {"tables": Or(a.state.table_bits == 0, tables), "flag": ULE(a.is_barren, 1)}

    def post(self, s, a, new, result):
        facts = {"flags": And(new.state.flags | 40 == a.state.flags | 40, new.chunk_size == a.length)}
        return facts | self.w.tables(new, new.state) | self.looked_up(s, a.state, a.is_barren != 0, a.at, a.length)

    def cuts(self, a):
        def tables(s):
            state = self.state(s)
            return self.w.tables(self.ghosts(s), state) | {"flags": state.flags | 8 == a.state.flags | 8}

        swapped = lambda s: self.swapped(s, s["base"], a.length, resized(s["count"]))
        outer = lambda s: {"i": ULE(s["i"], s["count"])} | swapped(s)
        return [
            Cut("if (settings.landmark_bits)", tables, note=lambda s: {"chunk_size": a.length}),
            Loop("state.favorite *= !!", outer, up("i"), note=lambda s: {"began": s["i"]}),
            Loop("i < end; ++i)", lambda s: {"i": order(s["began"], s["i"], s["end"])} | swapped(s), up("i")),
        ]


class Prepare(Indexing):
    members, writes = Pick.members, ["picks", "prepared"]

    def pre(self, s, a):
        return self.chunk(a.at, a.length) | {"dictionary": self.w.dictionary_end != 0}

    def cuts(self, a):
        return [Loop("i < kFirstNode + count", lambda s: {"i": order(16, s["i"], PICKS + 16)}, up("i"))]


class BrotliQuickIndex(Indexing):
    writes = [*IndexAll.writes, "prepared"]
    sets = [*IndexAll.sets, "state.is_prepared", "prepared", "special prepared"]

    def tables(self, a, old, state):
        tables = Or(state.table_bits == 0, And(*self.w.tables(a, state).values()))
        return {"tables": tables, "flags": state.flags | 40 == old.flags | 40} | self.w.prepared(a, state)

    def pre(self, s, a):
        facts = {"range": And(order(32, a.at, WORD), order(80, self.w.size), ULE(a.end, self.w.size - 80))}
        given = And([vars(a.settings)[it] == vars(self.w)[it] for it in ("grams0", "grams1", "grams2")])
        return facts | {"given": given} | self.tables(a, a.state, a.state)

    def post(self, s, a, new, result):
        return self.tables(new, a.state, new.state)

    def cuts(self, a):
        def invariant(s):
            facts = {"at": order(32, s["at"], WORD + CHUNK), "leniency": ULE(self.state(s).leniency, 3)}
            return facts | self.tables(self.ghosts(s), a.state, self.state(s))

        return [Loop("at += kChunk)", invariant, up("at"))]


class Walking(Indexing):
    members = ["sources", "found", "equal_before", "probes", "reaches"]
    structs = {"rounds": (48, 8, {f"it{it}": (8 * it, 8) for it in range(6)}), "trust": (4, 4, {"it": (0, 4)})}
    structs["all"] = (136, 8, {a: (8 * b, 8) for b, a in enumerate(WALKERS)})
    pointers = {"all.chunk": "bytes", "all.scratch": "valid"}
    long = ["all.state", "all.dictionary_end", "dictionary_end"]
    # Of which it changes one cell.
    slots = []

    def __init__(self, world, function):
        super().__init__(world, function)
        self.changes |= dict.fromkeys(overlapping(self.slots))
        for it in self.slots:
            start, _, size = SCRATCH[it]
            self.changes[it] = lambda a, start=start, size=size: [(start + size * wide(self.slot(a)), size)]

    def any_value(self, s, name, size, variable):
        own = {"all.state": self.w.state.region.anchor, "all.scratch": self.w.scratch.anchor}
        return Value.of(own[name]) if name in own else super().any_value(s, name, size, variable)

    def slot(self, a):
        return a.walker * ROUNDS + a.round

    def known(self, a):
        facts = {"limit": ULE(a.all.limit, a.chunk_size + 32), "walker": And(ULT(a.walker, 6), ULT(a.round, ROUNDS))}
        facts["known"] = And(a.all.state == self.w.state.region.anchor, a.all.scratch == 0)
        return self.chunk(a.all.chunk, a.chunk_size) | facts

    def padded(self, s, chunk, length):
        return self.sources(s, chunk, length + 64) | self.w.stopped(s, length)

    def is_probe(self, s, chunk, length, it):
        probe = self.w.get(s, "probes", it)
        is_fine = And(ULE(probe, length + 32), self.is_source(chunk)(probe, self.w.get(s, "found", it)))
        return And(self.w.have(s, "probes found", it), is_fine)

    def probes(self, s, chunk, length, rounds):
        is_in = lambda it: Or([ULT(it - ROUNDS * a, b) for a, b in enumerate(rounds)])
        facts = self.w.each(s, "probes found", lambda it: Implies(is_in(it), self.is_probe(s, chunk, length, it)))
        return facts | self.w.all_(s, "equal_before", is_in) | self.w.all_(s, "reaches", is_in)

    def walked(self, s, chunk, length, rounds):
        rounds = vars(rounds).values()
        return {"rounds": And([ULE(it, 684) for it in rounds])} | self.probes(s, chunk, length, rounds)

    def rounds(self, chunk, length, last, others):
        """Cuts for the loop, in which the walkers start at `last` or before."""

        def invariant(s, step=0):
            _, _, *all_, _, _, _ = s.lanes("all", 8)
            facts, round_ = {"last": ULE(last(s), CHUNK)}, s["round"]
            for it, (at, bound, rounds) in enumerate(zip(s.lanes("at", 8), all_, all_[6:])):
                is_short = And(ULE(round_ + bound + step, 682 + at + 1), Or(step == 1, ULE(at, bound)))
                is_in = And(ULE(bound, last(s) + 1), ULE(at, 1 << 14 if step else last(s)), ULE(rounds, round_))
                facts[f"walker {it}"] = And(is_in, Or(rounds != 0, is_short))
            facts["busy"] = Or(s["busy"] == sum(If(it == 0, wide(number(1)), 0) for it in all_[6:]), s["busy"] == 0)
            if not step:
                facts = provided(Or(s["busy"] != 0, round_ != 0), facts)
                facts["none"] = And([ULE(it, round_) for it in all_[6:]])
            facts = {"round": ULE(round_, 684 - step)} | facts
            facts["defined"] = Not(formula((s.value("at") + s.value("all")).poison))
            done = [resized(If(it == 0, round_ + step, it)) for it in all_[6:]]
            return facts | self.probes(s, chunk, length, done) | others(s)

        return [
            Loop("for (size_t round = 0, busy", invariant, up("round")),
            Cut("++round;", lambda s: invariant(s, 1) | {"some": s["busy"] != 0}, forget={"at": 8}),
        ]


class Continue(Walking):
    writes, sets = ["sources", "valid"], ["trust.it"]

    def pre(self, s, a):
        facts = {"range": And(ULE(a.at, a.chunk_size + 33), ULE(a.end, a.chunk_size + 1))}
        facts["distance"] = self.is_source(a.chunk)(a.at, a.at - a.distance)
        return self.chunk(a.chunk, a.chunk_size) | facts | self.padded(s, a.chunk, a.chunk_size)

    def post(self, s, a, new, result):
        return self.padded(s, a.chunk, a.chunk_size)

    def cuts(self, a):
        outer = lambda s: {"at": order(wide(a.at), s["at"], CHUNK + 64)} | self.padded(s, a.chunk, a.chunk_size)
        inner = lambda s: {
            "i": And(s["i"] - s["at"] & self.lanes - 1 == 0, order(s["at"], s["i"], s["at"] + 32))
        } | self.padded(s, a.chunk, a.chunk_size)
        return [
            Loop("at += kSpan, equal", outer, up("at"), defined=["lost", "*trust"]),
            Loop("runs >>= kLanes)", inner, up("i")),
        ]


class GoFar(Walking):
    writes, sets, reached = ["sources", "valid"], ["state.favorite", "state.trust"], ["state"]
    slots = ["found", "probes", "equal_before"]

    def pre(self, s, a):
        facts = {"bounds": And([ULE(vars(a.all)[f"bounds{it}"], a.chunk_size + 1) for it in range(6)])}
        is_probe = self.is_probe(s, a.all.chunk, a.chunk_size, self.slot(a))
        facts["probe"] = And(is_probe, self.w.get(s, "probes", self.slot(a)) == a.at)
        facts["equal"] = self.w.has(s, "equal_before", self.slot(a))
        return self.known(a) | facts | self.padded(s, a.all.chunk, a.chunk_size)

    def post(self, s, a, new, result):
        facts = {"on": order(a.at + 1, result, a.chunk_size + 33), "equal": self.w.has(s, "equal_before", self.slot(a))}
        facts["probe"] = self.is_probe(s, a.all.chunk, a.chunk_size, self.slot(a))
        return facts | self.padded(s, a.all.chunk, a.chunk_size)

    def cuts(self, a):
        is_in = lambda s: {"at": order(wide(a.at), s["at"], wide(a.chunk_size + 32))}
        return [Loop("while (Zeros(", is_in, up("at"))]


class PreferFavorite(Walking):
    writes, sets = Continue.writes, ["state.trust"]

    def pre(self, s, a):
        facts = {"range": And(a.length == a.chunk_size, ULE(a.first, a.length))}
        facts["reach"] = ULE(a.reach, least(a.chunk - 31, self.w.reach))
        return self.chunk(a.chunk, a.length) | facts | self.indexed(s, a.chunk, a.length)

    def post(self, s, a, new, result):
        return self.padded(s, a.chunk, a.length)

    def cuts(self, a):
        padded, length = lambda s: self.padded(s, a.chunk, a.length), wide(a.length)
        padding = lambda s: {
            "i": And(s["i"] - length & self.lanes - 1 == 0, order(length, s["i"], length + 64))
        } | self.sources(s, a.chunk, s["i"])
        return [
            Loop("i < length + 64;", padding, up("i")),
            Loop("i += 256)", lambda s: {"i": ULT(s["i"], WORD)} | padded(s), up("i")),
        ]


class Walk(Walking):
    writes = [*Walking.members, "valid"]
    sets = [*GoFar.sets, *(f"rounds.it{it}" for it in range(6))]
    this = "rounds"

    def pre(self, s, a):
        facts = {"range": And(a.length == a.chunk_size, ULE(a.first, a.length), ULE(a.limit, a.length + 32))}
        return self.chunk(a.chunk, a.length) | facts | self.padded(s, a.chunk, a.length)

    def post(self, s, a, new, result):
        return self.walked(s, a.chunk, a.length, new.rounds) | self.padded(s, a.chunk, a.length)

    def cuts(self, a):
        return self.rounds(a.chunk, a.length, lambda s: wide(a.length), lambda s: self.padded(s, a.chunk, a.length))


class GoFarInList(Walking):
    slots, sets, reached = ["reaches"], ["state.favorite"], ["state"]

    def ended(self, s, chunk, length):
        is_after = lambda it: ULT(it - self.count(s), 32)
        return self.listed(s, chunk, length) | self.w.all_(s, "starts", is_after, lambda _, it: it == 32767, " after")

    def pre(self, s, a):
        return self.known(a) | {"k": ULT(a.k, self.count(s))} | self.ended(s, a.all.chunk, a.chunk_size)

    def post(self, s, a, new, result):
        is_done = Or([And(a.walker == it, vars(a.all)[f"rounds{it}"] != 0) for it in range(6)])
        return {"on": order(a.k + 1, result, 2048 + 16), "end": Or(is_done, self.w.has(s, "reaches", self.slot(a)))}

    def cuts(self, a):
        is_passed = lambda s: ULT(wide(self.w.get(s, "starts", resized(s["k"]))), s["end"])
        invariant = lambda s: {"k": order(wide(a.k), s["k"], wide(self.count(s) - 1)), "passed": is_passed(s)}
        return [Loop("[k + 16]) < end)", invariant, up("k"))]


class WalkList(GoFarInList):
    writes, slots, reached, this = [*Walking.members[1:], "starts"], [], [], "rounds"
    sets = [*GoFarInList.sets, *(f"rounds.it{it}" for it in range(6))]

    def pre(self, s, a):
        facts = {"range": And(ULE(a.first, 1024), ULE(a.limit, a.chunk_size + 32))}
        return self.chunk(a.chunk, a.chunk_size) | facts | self.listed(s, a.chunk, a.chunk_size)

    def post(self, s, a, new, result):
        return self.walked(s, a.chunk, a.chunk_size, new.rounds)

    def cuts(self, a):
        return [
            Cut("Walkers all {", lambda s: self.ended(s, a.chunk, a.chunk_size)),
            Loop("[skipped]) < first)", lambda s: {"skipped": ULE(s["skipped"], s["count"])}, up("skipped")),
            *self.rounds(a.chunk, a.chunk_size, lambda s: s["count"] - 1, lambda s: {}),
        ]


class DropWhatLeftTheWindow(Indexing):
    members, writes, sets = ["sources"], ["sources", "valid"], GoFar.sets

    def pre(self, s, a):
        return self.chunk(a.at, a.length) | self.indexed(s, a.at, a.length)

    def post(self, s, a, new, result):
        return self.indexed(s, a.at, a.length)

    def cuts(self, a):
        return [Loop("int32_t i = 0;", lambda s: {"i": s["i"] >= 0} | self.indexed(s, a.at, a.length), up("i"))]


class LookBack(Walking):
    writes, negative = ["starts", "ends", "distances", "list", "equal_before"], ["lowest"]

    def nodes(self, s, a, count, lowest=lambda _: -256, highest=CHUNK + 48, first=0):
        def holds(it):
            start, distance = signed(resized(self.w.get(s, "starts", it), 16)), self.w.get(s, "distances", it)
            is_in = And(lowest(it) <= start, start <= highest, start >= -a.at)
            return Implies(
                order(16, it, resized(count) - 1), And(self.w.has(s, "starts", it), is_in, ULE(distance, self.w.reach))
            )

        is_in = lambda it: order(first, it, resized(count) - 1)
        facts = self.w.all_(s, "ends", is_in, lambda at, it: Or(UGE(at, 16), it == 32768))
        return facts | self.w.all_(s, "distances", is_in, title=" are set") | self.w.each(s, "starts distances", holds)

    def pre(self, s, a):
        facts = {"at": And(a.at == a.chunk, order(16, a.count, 17))} | self.chunk(a.at, a.chunk_size)
        return facts | self.walked(s, a.at, a.chunk_size, a.rounds) | self.nodes(s, a, a.count)

    def post(self, s, a, new, result):
        return {"count": order(16, result, 17 + 6 * 684)} | self.nodes(s, a, result)

    def cuts(self, a):
        w = self.w

        def found(s, count, lowest):
            is_near = lambda at, it: signed(resized(it, 16)) <= a.chunk_size + 33
            near = w.all_(s, "starts", lambda it: order(a.count, it, resized(count) - 1), is_near, " are near")
            return self.nodes(s, a, count, lambda it: If(ULT(it, a.count), -256, lowest(it))) | near

        def listed(s, count, is_in, first=number(0)):
            rises = lambda at, it: Or(at == 0, at == first, ULT(w.get(s, "list", at - 1), it))
            return w.all_(s, "list", is_in, lambda at, it: And(order(a.count, it, resized(count) - 1), rises(at, it)))

        def ordered(s, count):
            facts = {"unfinished": ULE(s["unfinished"], count)}
            return facts | found(s, count, lambda _: number(-30)) | listed(s, count, s["unfinished"])

        def walkers(s):
            facts = {"w": ULE(s["w"], 6), "count": order(wide(a.count), s["count"], 17 + 684 * s["w"])}
            facts["equal_before"] = self.walked(s, a.at, a.chunk_size, a.rounds)["equal_before"]
            return facts | ordered(s, s["count"])

        def copying(s):
            facts = {
                "i": s["i"] == s["count"] + s["to"] - s["end"],
                "count": order(s["began"], s["count"], s["end"] + 7),
            }
            return facts | ordered(s, least(s["count"], s["end"]))

        floor = lambda s: -30 - 32 * (7 - resized(s["round"]))

        def rounds(s):
            facts = {"round": And(ULE(s["round"], 7), ULE(s["unfinished"], s["count"]))}
            return facts | found(s, s["count"], lambda _: floor(s)) | listed(s, s["count"], s["unfinished"])

        def extending(s):
            i, left, end = (resized(s[it]) for it in ("i", "left", "unfinished"))
            next_ = If(i == end, 1 << 14, w.get(s, "list", i))
            facts = {"i": order(s["left"], s["i"], s["unfinished"])}
            facts["left"] = Or(left == 0, ULT(w.get(s, "list", left - 1), next_))
            facts |= listed(s, s["count"], lambda it: Or(ULT(it, left), And(UGE(it, i), ULT(it, end))), i)
            return facts | found(s, s["count"], lambda it: floor(s) - If(ULT(it, next_), number(32), 0))

        return [
            Loop("w < kWalkers", walkers, up("w"), lambda s: [s["w"] == it for it in range(7)], keeps_cases=True),
            Loop("while (i < to", lambda s: {"i": order(ROUNDS * s["w"], s["i"], s["to"])}, up("i")),
            Note("const size_t end =", note=lambda s: {"began": s["count"]}),
            Loop("count += kLanes)", copying, up("count"), defined=["unfinished"]),
            Loop("round && unfinished", rounds, down("round")),
            Loop("i < unfinished", extending, up("i"), defined=["left"]),
        ]


class Choose(LookBack):
    members = ["at_start", "at_end", "cost", "base", "best"]
    writes = [*members, "starts", "first", "previous", *PATHS[:3]]

    def pre(self, s, a):
        facts = {
            "at": And(
                order(32, a.at, a.at + a.limit, WORD - 64),
                ULE(self.w.origin, a.at),
                a.available == a.at - self.w.origin,
            )
        }
        facts["range"] = And(-1024 <= a.lowest, a.lowest <= 1024, a.lowest >= -a.at, ULE(a.limit, CHUNK + 32))
        return facts | {"count": order(16, a.count, 17 + 6 * 684)} | self.nodes(s, a, a.count)

    def chosen(self, s, a, first):
        def holds(it):
            start, end, distance = (self.w.get(s, part, it) for part in PATHS[:3])
            is_in = And(order(a.at + a.lowest, start, start + 2, end, a.at + a.limit), UGE(start + 256, a.at))
            follows = Or(it == first, ULE(self.w.get(s, "path.ends", it - 1) + 2, end))
            is_fine = And(self.w.have(s, " ".join(PATHS[:3]), it), is_in, follows, self.w.is_before(distance, start))
            return Implies(order(first, it, PATH_END - 1), is_fine)

        return self.w.each(s, " ".join(PATHS[:3]), holds)

    def post(self, s, a, new, result):
        return {"first": order(64, result, PATH_END)} | self.chosen(s, a, result)

    def cuts(self, a):
        w, low = self.w, lambda it: it & 8191
        short = lambda s, name, it: signed(resized(w.get(s, name, it), 16))
        is_node = lambda end: lambda it: order(16, it, least(resized(end), a.count) - 1)
        is_earlier = lambda it, last: Or(low(it) == 0, order(16, low(it), last))

        def starts(s, done):
            def holds(it):
                start, end, nearest = (
                    short(s, "starts", it),
                    short(s, "ends", it),
                    w.get(s, "distances", it) - a.available,
                )
                is_late = And(start >= a.lowest, Or(start >= nearest, start >= end, start >= a.limit))
                return Implies(is_node(done)(it), is_late)

            return self.nodes(s, a, a.count, highest=32767) | w.each(s, "starts", holds, " are late")

        def prepared(s, done, middle=number(16), moved=number(1 << 14)):
            is_moved = lambda at, it: Implies(And(ULE(middle, at), ULT(at, moved)), UGE(it, middle))
            is_first = lambda at, it: And(order(16, it, at), ULE(at - it, 12), is_moved(at, it))
            facts = w.all_(s, "first", is_node(done), is_first)
            return facts | w.all_(s, "at_start", is_node(done), lambda _, it: low(it) == 0)

        def preparing(s):
            k = s["k"]
            facts = {"index": And([b == resized(k, 16) + a for a, b in enumerate(s.lanes("index", 2))])}
            facts |= self.steps(s, 2 * self.lanes, 16, k, wide(a.count) + 15, name="k") | starts(s, k) | prepared(s, k)
            facts |= w.all_(s, "at_end", is_node(k), lambda _, it: low(it) == 0)
            facts |= w.all_(s, "cost", is_node(k), lambda at, it: low(it) == at)
            return facts | w.all_(s, "base", is_node(k), lambda _, it: low(it) == 0)

        def seeking(s):
            facts = {"middle": s["middle"] == LShR(wide(a.count) + 17, 1) + 24 - s["tries"]}
            return facts | {"tries": ULE(s["tries"], 24)}

        def moving(s):
            facts = {"i": order(s["middle"], s["i"], s["middle"] + 12)}
            return facts | prepared(s, a.count, resized(s["middle"]), resized(s["i"]))

        def stepping(s, apart=None):
            k, middle, (second, first) = resized(s["k"]), resized(s["middle"]), s.lanes("best", 4)
            end = k + resized(s[apart]) if apart else a.count
            is_done = lambda it: Or(order(16, it, k - 1), order(middle, it, end - 1))
            facts = {"k": And(order(16, s["k"], s["middle"], wide(a.count)), order(middle, end, a.count))}
            facts["best ones"] = And(is_earlier(first, k - 1), is_earlier(second, end - 1))
            is_base = lambda at, it: Or(low(it) == 0, And(low(it) == at, is_done(at)))
            facts |= w.all_(s, "base", is_node(a.count), is_base)
            is_set = lambda it: Or(is_done(it), it == 15, And(bool(apart), it == middle - 1))
            facts |= w.all_(s, "best", is_set, lambda at, it: is_earlier(it, at))
            facts |= w.all_(s, "previous", is_done, lambda at, it: is_earlier(it, at - 1))
            return facts | prepared(s, a.count, middle)

        def following(s, node=number(0), done=0):
            i, most_, count = resized(s["i"]), s["most"], resized(PATH_END - 1 - s["i"])
            facts = {"i": order(64, s["i"], PATH_END - 1), "node": And(ULT(node, 8192), is_earlier(node, a.count - 1))}
            facts["defined"] = Not(formula((s.value("i") + s.value("most")).poison))
            facts["most"] = And(most_ + 2 * count <= a.limit, most_ <= a.limit)
            facts["least"] = most_ >= -(1 << 16) - (1 << 14) * (s["turn"] + done) + 2 * node
            facts["next"] = Or(count == 0, a.at + most_ + 2 <= w.get(s, "path.ends", i + 1))
            return facts | self.chosen(s, a, i + 1)

        def turns(s):
            facts = {"turn": s.offset("__begin2", s.slot("best")) == 4 * wide(s["turn"])}
            return facts | following(s)

        return [
            Loop("k += kLanes16, index", preparing, up("k")),
            Loop("tries && scratch.first", seeking, down("tries")),
            Loop("i < middle + kLookBack", moving, up("i")),
            Loop("k + apart < count", lambda s: stepping(s, "apart"), up("k"), defined=["best"]),
            Loop("for (; k < middle", stepping, up("k"), defined=["best"]),
            Note("int32_t most = limit", note=lambda s: {"turn": number(0)}),
            Loop("last : best)", turns, up("turn"), lambda s: [s["turn"] == it for it in range(3)], keeps_cases=True),
            Note("node = last & kNodeMask", note=lambda s: {"turn": s["turn"] + 1}),
            Loop(
                "node = last & kNodeMask",
                lambda s: self.small_node(s) | following(s, resized(s["node"])),
                down("node"),
                defined=["node"],
            ),
        ]

    def small_node(self, s):
        return {"small": self.small(s, "node")}


class Measure(Compare, LookBack):
    writes, long = [*Compare.writes, "distances"], ["sources_end"]

    def pre(self, s, a):
        is_in = And(order(a.chunk_size, a.limit, a.chunk_size + 32), ULE(a.chunk + a.limit + 80, self.w.size))
        return super().pre(s, a) | {"limit": is_in}

    def measured(self, s, a, count):
        return self.nodes(s, SimpleNamespace(at=a.chunk), least(resized(count), a.count) + 16, first=16)

    def post(self, s, a, new, result):
        return {"count": result == a.count + 16} | self.measured(s, a, a.count)

    def cuts(self, a):
        w, lanes = self.w, 2 * self.lanes

        def up_to(s, done):
            is_after = lambda it: And(ULT(it - 16 - a.count, lanes), UGE(it - 16, resized(done)))
            facts = {"covered": ULE(s["Measure.covered"], s["limit"])}
            facts |= w.all_(s, "ends", is_after, lambda _, it: it == 0, " after")
            return facts | self.measured(s, a, done) | self.compared(s, resized(done), a.count)

        def marked(s, done):
            within = lambda it: wide(it - 16) - s["first"]
            goes_on = lambda it: And(ULT(within(it), 64), LShR(s["go_on"], within(it)) & 1 == 1)
            is_in = lambda at, it: ULE(w.get(s, "distances", at), a.chunk + least(it, a.limit))
            facts = {"go on": LShR(s["go_on"], least(done, s["count"]) - s["first"]) == 0}
            return facts | up_to(s, done) | w.all_(s, "ends", goes_on, is_in, " go on")

        outer = lambda s: self.steps(s, 64, s["first"], PICKS + 64, name="first") | up_to(s, s["first"])
        inner = lambda s: self.steps(s, lanes, s["first"], s["i"], s["first"] + 64) | marked(s, s["i"])
        return [
            Loop("first += 64)", outer, up("first"), defined=["last"]),
            Loop("i += kLanes16)", inner, up("i"), defined=["go_on"]),
            Loop("go_on &= go_on - 1)", lambda s: marked(s, s["first"] + 64), down("go_on"), defined=["last"]),
        ]


class LookUpPrepared(Measure):
    writes = [*Pick.members, *Measure.writes]

    def pre(self, s, a):
        is_in = And(order(a.length, a.limit, a.length + 32), ULE(a.at + a.limit + 80, self.w.size))
        facts = {"range": And(a.length == a.chunk_size, is_in, ULE(a.skims, 1))} | self.chunk(a.at, a.length)
        return facts | {"dictionary": self.w.dictionary_end != 0, "table": UGE(a.prepared, 4 << self.w.prepared_bits)}

    def post(self, s, a, new, result):
        return {"count": order(16, result, PICKS + 16)} | self.nodes(s, a, result, first=16)

    def cuts(self, a):
        def looking(s):
            facts = {"i": order(16, s["i"], PICKS + 16)}
            return facts | self.w.all_(s, "steps", lambda it: ULT(it - 16, resized(s["i"]) - 16))

        keeping = lambda s: {"kept": order(16, s["kept"], s["i"], s["count"])} | self.nodes(s, a, s["count"], first=16)
        return [
            Cut("i < kFirstNode + picked", lambda s: self.picked(s, a.at, a.length, resized(s["picked"]) + 8)),
            Loop("i < kFirstNode + picked", looking, up("i")),
            Loop("i < count; ++i", keeping, up("i"), defined=["kept"]),
        ]


class Covered(Step):
    def pre(self, s, a):
        are_set = lambda name: self.w.all_(s, name, lambda it: order(16, it, a.count - 1))
        return {"count": order(16, a.count, PICKS + 16)} | are_set("starts") | are_set("ends")

    def cuts(self, a):
        invariant = lambda s: {"i": order(16, s["i"], s["count"])}
        return [Loop("i < count;", invariant, up("i"), defined=["sum", "last"])]


class CostOfWalk(Walking):
    def pre(self, s, a):
        is_in = And(ULE(a.start, a.length), order(a.end, a.stop, 4 * CHUNK), ULE(a.chunk + a.stop + 80, self.w.size))
        return self.chunk(a.chunk, a.length) | {"range": is_in} | self.padded(s, a.chunk, a.length)

    def cuts(self, a):
        return [Loop("at <= last &&", lambda s: {"at": ULE(s["at"], 4 * CHUNK)}, up("at"), defined=["cost"])]


class PreferPrepared(LookUpPrepared):
    members, writes = ["sources"], [*LookUpPrepared.writes, "sources", "valid"]

    def pre(self, s, a):
        is_in = And(order(a.limit, a.stop, 4 * CHUNK), ULE(a.at + a.stop + 80, self.w.size))
        return super().pre(s, a) | {"stop": is_in} | self.padded(s, a.at, a.length)

    def post(self, s, a, new, result):
        return self.padded(s, a.at, a.length)

    def cuts(self, a):
        padded = lambda s: self.padded(s, a.at, a.length)
        covered = lambda s: {"covered": ULE(s["PreferPrepared.covered"], wide(a.length))}
        outer = lambda s: {"k": order(16, s["k"], s["count"])} | covered(s) | padded(s)
        inner = lambda s: {"i": And(s["i"] >= s["within"], ULE(s["i"], CHUNK + 8))} | padded(s)
        return [
            Loop("k < count; ++k", outer, up("k"), defined=["saved", "credit", "PreferPrepared.covered"]),
            Loop("i < end; i += kLanes", inner, up("i"), defined=["saved"]),
        ]


class Repeated(Step):
    def pre(self, s, a):
        return {"count": order(16, a.count, CHUNK + 32)} | self.w.all_(s, "distances", a.count)

    def cuts(self, a):
        return [Loop("i += kLanes)", lambda s: self.steps(s, self.lanes, 16, s["i"], WORD), up("i"), defined=["sum"])]


def follows(w, before, start, end, distance, lowest, nearest, top):
    is_in = And(order(start, start + 2, end, top), order(lowest, before, before + 2, end), end > nearest)
    return And(is_in, w.is_before(distance, start))


def appended(w, s, first, end, *limits):
    """Matches that end after the first two `limits`."""

    def holds(it):
        before = If(it == first, limits[0], w.get(s, "path.ends", it - 1))
        is_fine = follows(w, before, *(w.get(s, part, it) for part in PATHS[:3]), *limits)
        return Implies(And(ULE(first, it), ULT(it, end)), And(w.have(s, " ".join(PATHS[:3]), it), is_fine))

    return {"appended": order(first, end, first + 1800)} | w.each(s, " ".join(PATHS[:3]), holds)


class Cover(Choose):
    members, writes = [], ["starts", "ends", "distances", "first", "previous", *PATHS[:3]]

    @property
    def options(self):
        is_arm = "NEON" in self.function.name
        return {} if is_arm else {"assembly": {"Cover": Block(SOURCE, self.function.name)}}

    def pre(self, s, a):
        facts = {it: super(Cover, self).pre(s, a)[it] for it in ("at", "count")}
        facts["range"] = And(a.lowest <= 1024, a.lowest >= -a.at, ULE(a.limit, CHUNK + 32), order(1, a.to, 16))
        return facts | self.nodes(s, a, a.count, first=16)

    def limits(self, a):
        return a.at + a.lowest, a.at - 256, a.at + a.limit

    def post(self, s, a, new, result):
        return appended(self.w, s, a.to, result, *self.limits(a))

    def cuts(self, a):
        w, lanes = self.w, 2 * self.lanes
        written = lambda s: s.offset("Cover.out", w.parts["path.starts"]) - w.parts["path.starts"].start
        to = lambda s: resized(LShR(written(s), 2))
        last = lambda s: If(to(s) == a.to, a.at + a.lowest, w.get(s, "path.ends", to(s) - 1))
        is_early = lambda last, end: Or(last == -32768, And(last < end, last < end - 1))
        early = lambda s: {"last": And(list(map(is_early, s.lanes("last", 2), s.lanes("end", 2))))}

        def prepared(s, count):
            def holds(it):
                limit, end, distance = (w.get(s, name, it) for name in ("first", "previous", "distances"))
                start = signed(resized(w.get(s, "starts", it), 16))
                is_in = And(order(768, start + 1024, limit, limit + 2, end, a.limit + 1024), start >= -a.at)
                is_fine = Or(limit == 0, And(is_in, w.is_before(distance, a.at + start)))
                return Implies(order(16, it, count - 1), And(w.have(s, "first previous", it), is_fine))

            facts = w.each(s, "first previous starts distances", holds, " prepared")
            return facts | self.nodes(s, a, a.count + 64, highest=32767, first=16)

        def path(s, covered):
            facts = {"out": And(written(s) & 3 == 0, ULT(written(s), 8192))}
            facts["covered"] = order(3 * (to(s) - a.to), covered, CHUNK + 1056)
            facts["last"] = And(order(a.at + a.lowest, last(s), WORD + 1024), ULE(last(s) + 1024, a.at + covered))
            return facts | self.post(s, a, None, to(s))

        def covering(s):
            facts = self.steps(s, lanes, 16, s["i"], wide(a.count) + 15)
            return facts | prepared(s, resized(s["i"]) + lanes) | path(s, s["Cover.covered"])

        def turns(s):
            """Whether it is taken, the node, and what is covered before."""
            covered = s["earlier"]
            for it in range(lanes + 1):
                is_taken, node = 2 * s["taken"] >> lanes - it & 1 == 1, resized(s["i"]) + it
                yield is_taken, node, covered
                covered = If(is_taken, w.get(s, "previous", node), covered)

        def taken(s):
            *all_, last = turns(s)
            is_free = [Implies(a, ULT(c, w.get(s, "first", b))) for a, b, c in all_]
            return {"taken": And(s["Cover.covered"] == last[2], *is_free)}

        half = lambda s: s.offset("__begin3", s.pointer(s["__end3"]).part)
        so_far = lambda s: [it[2] for it in turns(s)][:: self.lanes]
        putting = lambda s: path(s, If(half(s) == 0, so_far(s)[0], If(half(s) == 8, *so_far(s)[1:])))

        def put(s):
            count, before, all_ = number(0), last(s), []
            for is_taken, node, covered in list(turns(s))[simplify(s["half"]).as_long() :][: self.lanes + 1]:
                start = a.at + signed(resized(w.get(s, "starts", node), 16))
                match = before, start, a.at + w.get(s, "previous", node) - 1024, w.get(s, "distances", node)
                is_covered = And(order(a.at + a.lowest, before, WORD + 1024), ULE(before + 1024, a.at + covered))
                yield f"counted {len(all_)}", And(order(3 * (to(s) - a.to + count), covered, CHUNK + 1056), is_covered)
                yield f"fine {len(all_)}", Implies(is_taken, follows(w, *match, *self.limits(a)))
                all_.append((is_taken, count, match))
                count, before = count + If(is_taken, number(1), 0), If(is_taken, match[2], before)
            for lane in range(self.lanes):
                before = w.get(s, "path.ends", to(s) + lane - 1) if lane else last(s)
                match = before, *(w.get(s, it, to(s) + lane) for it in PATHS[:3])
                is_from = [And(a, b == lane, *map(eq, match, c)) for a, b, c in all_[lane:-1]]
                yield f"from {lane}", Or(ULE(all_[-1][1], lane), *is_from)
                yield f"follows {lane}", Or(ULE(all_[-1][1], lane), follows(w, *match, *self.limits(a)))

        return [
            Cut("prepare(kFirstNode);", lambda s: prepared(s, number(16))),
            Cut("(last > start,", early, forget={"last": 2}, defined=["last"]),
            Loop("i += kLanes16)", covering, up("i"), defined=["Cover.covered", "out"]),
            Cut(
                "size_t taken = 0;",
                lambda s: prepared(s, resized(s["i"]) + 2 * lanes),
                note=lambda s: {"earlier": s["Cover.covered"]},
            ),
            Cut("size_t half :", taken, forget={"taken": 8, "Cover.covered": 4}, defined=["taken", "Cover.covered"]),
            Loop(
                "size_t half :",
                putting,
                lambda s: ~half(s),
                lambda s: [half(s) == it for it in (0, 8, 16)],
                defined=["out"],
            ),
            Note("out += kept.count;", lemmas=lambda s: dict(put(s))),
        ]


class Stride(Swap):
    members, writes, pointers, long = [], ["tables0", *PATHS[:3]], {}, ["last"]
    structs, sets = {"count": (8, 8, {"it": (0, 8)})}, ["count.it"]

    def pre(self, s, a):
        is_in = And(order(self.w.origin + 64, a.at, a.end, a.end + 80, self.w.size), ULE(a.end - a.at, CHUNK + 32))
        return {"range": And(is_in, order(1, a.count.it, 16))} | self.whole(a)

    def post(self, s, a, new, result):
        facts = {"on": order(least(a.at + 1, a.end), result, a.end)}
        return facts | appended(self.w, s, a.count.it, new.count.it, a.at, a.at, result)

    def cuts(self, a):
        def invariant(s):
            at, to = resized(s["at"]), resized(s["to"])
            facts = {"at": And(order(wide(a.at), s["at"], s["stop"], s["end"]), self.small(s, "to"))}
            facts["stop"] = UGE(s["stop"], wide(least(a.at + 1, a.end)))
            facts["last"] = order(1, s["last"], least(s["at"] - s["lowest"], s["max_backward"]))
            facts["to"] = ULE(4 * (to - a.count.it), at - a.at)
            return facts | appended(self.w, s, a.count.it, to, a.at, a.at, at)

        return [Loop("at < stop;", invariant, up("at"))]


class Reading(Step):
    """Only the input, from `bytes` on."""

    long = ["result"]

    def pre(self, s, a):
        return {"range": And(order(a.bytes, self.w.size), self.is_small(a), ULE(self.reads(a), self.w.size - a.bytes))}

    def cuts(self, a):
        return [Loop("for (size_t i", lambda s: {"i": ULT(s["i"], 1 << 40)}, up("i"))]


class BitsInUse(Reading):
    long, is_small, reads = [], lambda self, a: ULE(a.length, CHUNK), lambda self, a: a.length + 15


class OddBytes(Reading):
    is_small, reads = lambda self, a: True, lambda self, a: a.length


class Period(Reading):
    long, is_small, reads = [], lambda self, a: Or(a.most == 16, a.most == 128), lambda self, a: 4 * a.most

    def post(self, s, a, new, result):
        return {"period": ULE(result, a.most)}

    def cuts(self, a):
        return [Loop("for (size_t i", lambda s: {"i": s["i"] & 15 == 1}, up("i"))]


class FindStride(Indexing):
    sets, long = ["state.stride"], ["result"]

    def pre(self, s, a):
        return self.chunk(a.at, number(CHUNK)) | {"at": And(ULE(self.w.origin, a.at), ULE(a.least - 3, 1))}

    def cuts(self, a):
        return [Loop("distance <= kSpan", variant=up("distance")), Cut("size_t { 256 } * state.stride")]


class Matched(Step):
    def pre(self, s, a):
        is_in = lambda it: And(UGE(it, vars(a)["from"]), ULT(it, a.to))
        facts = {"path": order(vars(a)["from"], a.to, PATH_END)}
        return facts | self.w.all_(s, "path.starts", is_in) | self.w.all_(s, "path.ends", is_in)

    def is_in(self, s, a):
        return {"from": order(wide(vars(a)["from"]), s["from"], s["to"])}

    def cuts(self, a):
        return [Loop("from < to", partial(self.is_in, a=a), up("from"), defined=["sum"])]


class Shorter(Matched):
    pass


class Near(Matched):
    def pre(self, s, a):
        is_in = lambda it: And(UGE(it, vars(a)["from"]), ULT(it, a.to))
        return super().pre(s, a) | self.w.all_(s, "path.distances", is_in)


class Missed(Matched):
    long, options = ["result"], {"variables": {"seen": lambda: [Partial(0, 4096, 0)]}}

    def pre(self, s, a):
        return super().pre(s, a) | {"stop": And(a.bytes == 0, order(1024, a.stop, self.w.size))}

    def cuts(self, a):
        is_in = partial(self.is_in, a=a)
        outer = lambda s: is_in(s) | {"seen": ForAll(s.slot("seen"), lambda at: ULT(at, 4096))}
        return [Loop("at < stop -", outer, up("at")), Loop("while (from < to", is_in, up("from"))]


STEPS = [MatchEnd, Index, IndexSome, FindLandmarks, Pick, PickAny, Swap, TryRuns, Filter, Compare, StartTables]
STEPS += [IndexAll, Prepare, BrotliQuickIndex, Continue, GoFar, PreferFavorite, Walk]
STEPS += [GoFarInList, WalkList, DropWhatLeftTheWindow, LookBack, Choose, BitsInUse, OddBytes, Period, FindStride]
STEPS += [Measure, LookUpPrepared, Covered, CostOfWalk, PreferPrepared]
STEPS += [Repeated, Cover, Stride, Matched, Shorter, Near, Missed]
