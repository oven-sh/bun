"""The Rust for the stages of sequences does what `zstd_rfc.py` says, as long as its input does not change."""

import re
from dataclasses import replace
from functools import partial

from z3 import (
    And,
    BitVec,
    BitVecSort,
    BitVecVal,
    Extract,
    Function,
    If,
    Implies,
    LShR,
    Or,
    Sum,
    UGE,
    ULE,
    ULT,
    simplify,
)

from prover.contents import Words, is_same
from prover.ir.engine import Cut, Loops, Note
from prover.ir.modular import Shape, Snapshot, Spec, constant_array
from prover.values import Value, concat, congruence, select

from . import zstd_rfc as rfc
from . import zstd_sequences_exact as exact
from .zstd_rust import for_all_processors
from .zstd_rust_sequences import FILE, Sequences, data
from .zstd_rust_tables import FILE as TABLES, setters
from .zstd_sequences import KINDS, bits, wide

STARTS, WORDS = ["literals_at", "out_at"], Words("src")
# With zeros around the source: 8 bytes by the index of the first, and so many bits by that of the lowest.
padded = lambda start: WORDS.word(simplify(WORDS.base + start))
taken = Function("taken", BitVecSort(64), BitVecSort(64), BitVecSort(32))


class Source(rfc.Backwards):
    def read(self, count):
        self.position = self.position - count
        return wide(taken(self.position, count))


def extended(cut, invariant):
    return replace(cut, invariant=lambda s: cut.invariant(s) | invariant(s))


def refine_load(w, part):
    """Returns the definition of `padded`."""
    src = part.original = part.originals[0] = Words("src", 1)
    start = lambda c: c["start1"]
    word = lambda at: concat([If(ULT(at + it, src.size), src.word(src.base + at + it), 0) for it in range(8)])

    def folding(s, c):
        first, left, (start_at, end_at) = If(start(c) < 0, 0, start(c)), s.lanes("f", 8)[0], s.words("self", 2)
        is_next = And(ULT(left - 1, 8), start_at == src.base, end_at == src.base + first + left, ULE(first, src.size))
        return {"exact": And(is_next, s["accum"] == LShR(word(first), 8 * left))}

    w.refine(
        "load",
        lambda c: {},
        lambda c: {"exact": c.result.term == padded(start(c))},
        cuts=lambda c: [extended(it, partial(folding, c=c)) for it in w.coarse["load"].cuts(c)],
        given=lambda c: padded(start(c)) == word(start(c)),
    )
    return lambda at: padded(at) == word(at)


class Exact(Sequences):
    def __init__(self, arch):
        super().__init__(arch, exact.X64, exact.Arm64)
        self.coarse, self.specs = self.specs, {}
        for kind, part in zip(KINDS, self.rows):
            part.original = part.originals[0] = self.d.tables[kind]
        self.specify_reads()
        self.specify_finder()
        self.specify_output()
        if arch == "x64":
            self.specify_numbers()

    def instance_of(self, kernel):
        return [{"countdown": None}]

    def specify_reads(self):
        end, count = lambda c: c.old["end"]["all"], lambda c: wide(c["count"])

        def is_taken(start, lowest, count):
            """From any word that has the bits."""
            has_bits = And(start >= -1 << 60, start < 1 << 60, ULE(count, 32), ULE(lowest - 8 * start, 64 - count))
            return Implies(has_bits, wide(taken(lowest, count)) == rfc.field(padded(start), lowest - 8 * start, count))

        refine_load(self, self.src)
        self.specify(
            Spec(
                "read_below",
                self.function(FILE, "read_below"),
                self.coarse["load"].parameters | {"end": Shape(8, 8, {"all": (0, 8)})},
                lambda c: {"count": ULT(c["count"], 32), "end": end(c) >= -1 << 62},
                lambda c: {
                    "exact": And(
                        c.new["end"]["all"] == end(c) - count(c), c.result.term == taken(end(c) - count(c), count(c))
                    )
                }
                | {"bits": LShR(c.result.term, c["count"]) == 0},
                {"end": ["all"]},
                uses=["exact load"],
                given=lambda c: is_taken(end(c) - self.d.constants["REFILLED"] >> 3, end(c) - count(c), count(c)),
            )
        )

        def has_states(c):
            end, last = c.old["_2"]["__1"], 8 * self.d.src.size
            source, new = Source(None, end), c.new["_0"]
            states = [it == source.read(wide(self.d.logs[kind])) for it, kind in zip(new["states"], KINDS)]
            repeats = [a == b for a, b in zip(new["repeats"][4:], c.old["_4"]["all"])]
            count = {"exact count": Or(UGE(c["count"], 1 << 32), new["left"] == c["count"])}
            return count | {"exact": Or(UGE(end, last), And(*states, *repeats, new["bits_left"] == source.position))}

        def has_read(c):
            old, new, it = c.old["self"], c.new["self"], c.new["_0"]
            meant = [self.d.meant(a, self.d.tables[a].base + 8 * b) for a, b in zip(KINDS, old["states"])]
            source = Source(None, old["bits_left"])
            literal_length, offset_value, match_length = rfc.numbers(source, *(a[0] for a in meant))
            middle, states = source.position, rfc.next_states(source, *(a[1:] for a in meant))
            repeats = rfc.repeats_after(offset_value, literal_length, list(map(wide, old["repeats"][4:7])))
            numbers = zip(
                [it["literal_len"], it["match_len"], it["offset"], *new["repeats"][4:7]],
                [literal_length, match_length, repeats[0], *repeats],
            )
            return {
                "exact tag": (it["tag"] == 0) == (old["left"] == 0),
                "exact numbers": And([Or(old["left"] == 0, wide(a) == b) for a, b in numbers]),
                "exact states": And([Or(new["left"] == 0, a == b) for a, b in zip(new["states"], states)]),
                "exact end": Or(old["left"] == 0, new["bits_left"] == If(new["left"] == 0, middle, source.position)),
            }

        self.refine("Reader::new", lambda c: {}, has_states, uses=["read_below"])
        self.refine("Reader::next", lambda c: {}, has_read, uses=["read_below"])

    def specify_finder(self):
        d, t = self.d, exact.Trace(BitVec("countdown", 64))
        finder = lambda it: (it["rows"], it["loaded"], d.constants["REFILLED"] + it["spare"])
        index = lambda c: c["index"].as_long()

        def cuts(c):
            code = (it for block in self.coarse["Finder::find"].function.blocks.values() for it in block)
            old, (*_, sum_) = lambda: c.old["self"], [
                it.result for it in code if re.fullmatch(r"sum\d*", str(it.result))
            ]
            reshaped = lambda s: d.reshaped(
                t, index(c), s[sum_], old()["word"], *finder(old())[:2], [s[it] for it in exact.READS]
            )
            return [
                Note("let rows = [", note=lambda s: dict(zip(exact.READS, d.reads(*finder(old()))))),
                Cut("let mut bits = ", reshaped, forget=dict.fromkeys([sum_, *exact.READS], 8)),
            ]

        def has_found(c):
            others = zip(d.slots, range(d.group))
            others = [c.old["group"]["bits"][at] == c.new["group"]["bits"][at] for at, i in others if i != index(c)]
            is_next = If(c.is_true, *(d.is_at(c.view, index(c) + it, *finder(c.new["self"])) for it in (1, 0)))
            facts = d.were_found(c.new["group"], c.view, "", 0, lambda i: And(c.is_true, i == index(c)))
            same = congruence(d.src.word, c.old["self"]["loaded"], c.new["self"]["loaded"])
            return facts | {"exact finder": is_next, "others": And(others), "congruence": same}

        self.refine(
            "Finder::find",
            lambda c: {
                "exact finder": d.is_at(c.view, index(c), *finder(c.old["self"])),
                "exact word": c.old["self"]["word"] == d.src.word(c.old["self"]["loaded"]),
                "near": ULT(c.old["self"]["loaded"] - d.src.base + (1 << 60), 1 << 61),
            },
            has_found,
            cuts=cuts,
            given=lambda c: d.decodes(t, index(c), *finder(c.old["self"])),
            view=t,
            options={"lemmas": [exact.shifts_add_up], "needs_congruence": False},
        )

    def specify_numbers(self):
        d, t = self.d, exact.Trace(BitVec("countdown", 64))
        are = lambda name, lanes: {f"exact {name}": And([it == t(name, i) for i, it in enumerate(lanes)])}

        def cuts(c):
            numbers, sums = self.prepare_cuts(c)
            offsets = lambda s: Snapshot(s, self.group, c["self"])["offsets"]
            lens = lambda s: are("literal_length", s.lanes("literal_lens", 4)) | are(
                "match_length", s.lanes("match_lens", 4)
            )
            resolved = lambda s: are("offset", offsets(s)) | d.has_repeats(t, d.group, s.lanes("last", 4))
            return [extended(numbers, lambda s: lens(s) | are("offset_value", offsets(s))), extended(sums, resolved)]

        self.refine(
            "Group::prepare",
            lambda c: d.were_found(c.old["self"], c.view, "", 0) | d.has_repeats(c.view, 0, c.old["repeats"]["all"]),
            lambda c: d.were_prepared(c.new["self"], c.view, "", 0, d.out.base + c["position"])
            | d.has_repeats(c.view, d.group, c.new["repeats"]["all"]),
            cuts=cuts,
            given=lambda c: And([t.resolves(i) for i in range(d.group)]),
            view=t,
        )

    def specify_output(self):
        """The tape counts as written as far as it is right."""
        d, t, out = self.d, exact.Trace(BitVec("countdown", 64)), self.d.out
        start, match_start, end = t("out_at", 0), Sum(t.wide(["out_at", "literal_length"], 0)), t("out_at", 1)
        smaller = lambda a, b: If(ULT(a, b), a, b)
        out.ghost, d.stride = out.name, lambda s: s["stride"] if out.period(s) else 0

        def begin(c, right):
            c.state.ghosts |= {"first": Value.of(t.first), "step": Value.zero(1)}
            c.state.require("it may be written again", ULE(right, c.old["out"]))
            c.state.ghosts["out"] = Value.of(right)

        def is_next(c, it, literals, at):
            numbers = map(wide, [it["literal_len"], it["match_len"], it["offset"], literals, at])
            names = ["literal_length", "match_length", "offset", "literals_at", "out_at"]
            return {"exact sequence": c.view.are(names, 0, numbers)}

        def specify(name, precondition, at, right=start, cuts=lambda c: [], **options):
            is_done = lambda c: If(
                c.is_true, c.new["out"] == c.view("out_at", 1), UGE(c.new["out"], c.view("out_at", 0))
            )
            all_cuts = lambda c: [Note(at, note=lambda s: begin(replace(c, state=s), right) or {}), *cuts(c)]
            options |= {"cuts": all_cuts, "given": lambda c: t.advances(0), "view": t}
            self.refine(name, precondition, lambda c: {"exact output": is_done(c)}, **options)

        def copying(s):
            is_within = And(ULE(s["0"], s["done"]), ULE(s["done"], s["len"] + d.chunk))
            return {"exact": And(is_within, s[out] == s["to"] + smaller(s["done"], s["len"]))}

        def filling(s):
            period, stride, at = out.period(s), s["stride"].as_long(), s["to"] + s["done"]
            pattern = s.value("*with" if period >= 8 else "with")[:stride].term
            is_pattern = is_same(pattern, concat([out.byte(at - period + it % period) for it in range(stride)]))
            is_within = And(ULE(s["done"], s["len"] + d.chunk), s[out] == s["to"] + smaller(s["done"], s["len"]))
            return {"exact": And(is_within, Or(UGE(at, end), is_pattern))}

        repeat = lambda s: out.repeat(s, wide(t("offset", 0)), end)
        periods = lambda s: [And(s["period"] == it, s["out period"] == it) for it in range(1, d.chunk)]
        has_room = lambda s: And(out.holds(s["to"] - s["period"], s["period"]), out.holds(s["to"], s["len"] + d.chunk))
        is_period = lambda s: {"exact": And(s[out] == s["to"], end == s["to"] + s["len"], has_room(s))}
        self.coarse["run_special"].precondition = without(self.coarse["run_special"].precondition, "the first chunk")
        specify(
            "run_special",
            lambda c: is_next(c, c.old["sequence"], c["literals"], c["out"])
            | {"right": UGE(c.old["out"], smaller(start + d.chunk, match_start))},
            "let (offset, len) =",
            smaller(start + d.chunk, match_start),
            cuts=lambda c: [
                Loops("while done < len", copying, lambda s: ~s["done"], within="copy"),
                Note("repeat(offset, to, len)", note=repeat),
                Cut(
                    "to.sub(period)",
                    is_period,
                    None,
                    periods,
                    dict.fromkeys(["period", "out period", "to", "out"], 8),
                    keeps_cases=True,
                ),
                Loops("while done < len", filling, lambda s: ~s["done"], within="fill"),
            ],
            options={"needs_congruence": False},
        )
        is_doubled = lambda s: {"exact": And(s["out period"] == s["period"], s[out] == s["to"])}
        specify(
            "run_exactly",
            lambda c: is_next(c, c.old["it"], c["literals"], c["at"]),
            "let (mut period",
            cuts=lambda c: [
                Note("to.sub(period)", note=repeat),
                extended(*self.coarse["run_exactly"].cuts(c), is_doubled),
            ],
        )

        def is_prepared(c):
            group, i = c.old["self"], c["index"].as_long()
            facts, ends = d.were_prepared(group, c.view, "", -i, c["out"], [i]), map(wide, d.ends_of(group, "", i))
            return facts | {"starts": c.view.are(STARTS, 0, [c[a] + b for a, b in zip(["literals", "out"], ends)])}

        specify("Group::run", is_prepared, "let (literal_start", uses=["exact run_special"])
        specify(
            "Tape::write/slice",
            lambda c: is_next(c, c.old["it"], d.literals.base, out.base + c["position"])
            | {"right": UGE(c.old["out"], start)},
            "let len = ",
            uses=["exact run_special", "exact run_exactly"],
        )


def tables(arch, kind):
    w, d = setters(arch, kind, constant_array), data(arch, exact.X64, exact.Arm64)
    w.coarse, w.specs, shift = w.specs, {}, d.constants["NEXT_SHIFT"]
    first, address = w.anchor + w.rows[kind].start, wide(Extract(15, 0, w.anchor + w.rows[kind].start))
    row = lambda code, rank, log, address: d.row(code, *rfc.transition(rank, wide(log)), address)
    rank_in = lambda ranked, log: wide(bits(ranked, shift, 16) & (2 << log) - 1)
    finished = lambda ranked, log, address: row(ranked & ~(0xFFFF << shift), rank_in(ranked, log), log, address)
    w.specify(
        Spec(
            "finished_row",
            w.function(TABLES, "finished_row"),
            {},
            lambda c: {
                "rank": rank_in(c["ranked"], c["log"]) != 0,
                "table": And(ULE(c["log"], 9), c["address"] & 4095 == 0),
            },
            lambda c: {"exact": c.result.term == finished(c["ranked"], c["log"], wide(c["address"]))},
        )
    )
    # By symbol: how many of the states in front of a state have it.
    earlier = Function("earlier", BitVecSort(10), BitVecSort(64 * 16))
    before = lambda state: [wide(it) for it in Value.of(earlier(Extract(9, 0, state))).lanes(2)]
    counts = lambda c: [wide(If(it < 0, -it, it)) for it in c.old["counts"]["all"]]
    size, low = lambda c: 1 << wide(c["log"]), lambda it: Extract(9, 0, it)
    symbol = lambda state: Function("symbol", BitVecSort(10), BitVecSort(6))(low(state))
    listed = lambda s, place: Extract(5, 0, w.symbols.read(s, place).term)

    def has_symbol(s, c, state, place):
        return Implies(place == low(state) * low(c["_5.1"]) & low(size(c) - 1), symbol(state) == listed(s, place))

    def counts_up(c, state):
        steps = [
            b == a + If(symbol(state) == at, BitVecVal(1, 64), 0)
            for at, (a, b) in enumerate(zip(before(state), before(state + 1)))
        ]
        return Implies(ULT(state, size(c)), And(*steps, *map(ULE, before(state + 1), before(size(c)))))

    def ranked(c, at):
        it = symbol(state := LShR(at, 3))
        return select(it, c.old["codes"]["rows"]), select(it, counts(c)) + select(it, before(state))

    def is_ranked(c, at, it):
        code, rank = ranked(c, at)
        return And(it & ~(1024 << shift) == code | rank << shift, rank != 0, ULT(rank, 2 * size(c)))

    def spreading(s, c):
        start, left = s.lanes("rest", 8)
        done, codes = s["done"], c.old["codes"]["rows"]
        is_done = lambda at: Or(ULT(at, 8 * done), UGE(at, 8 * (done + left)))
        are = lambda name, more, state: And(
            [a | b + n + more << shift == it for it, a, b, n in zip(s.lanes(name, 8), codes, counts(c), before(state))]
        )
        return {
            "from both ends": And(
                start == first + 8 * done, ULE(done, size(c)), ULE(left, size(c)), left == size(c) - 2 * done
            ),
            "index": low(s["index"]) == low(done) * low(c["_5.1"]),
            "upwards": are("upwards", 0, done),
            "downwards": are("downwards", 1023, size(c) - done),
            "ranked": w.all_rows(s, kind, lambda at, it, _: is_ranked(c, at, it), is_done),
        }

    def counting(s, c):
        return {"state": s["done"], "done": s["done"] + 1}

    def load_symbol(c, s, pointer, *_):
        state, place = s["state"], w.symbols.index(pointer.offset)
        s.assume(And(has_symbol(s, c, state, place), counts_up(c, state)))
        s.establish("the symbol is right", symbol(state) == listed(s, place))
        s.ghosts["state"] = Value.of(size(c) - s["done"])
        return w.symbols.read(s, place)

    def finishing(s, c, done):
        holds = lambda at, it, _: If(ULT(at, done), it == row(*ranked(c, at), c["log"], address), is_ranked(c, at, it))
        return {"within": And(done & 7 == 0, ULE(done, 8 * size(c))), "exact": w.all_rows(s, kind, holds)}

    def cuts(c):
        (a, b), w.symbols.load = w.coarse["Tables::fill"].cuts(c), partial(load_symbol, c)
        return [
            Note("let mask = ", note=lambda s: {"done": BitVecVal(0, 64)}),
            replace(a, invariant=partial(spreading, c=c), note=partial(counting, c=c)),
            replace(b, invariant=lambda s: finishing(s, c, s.lanes("for", 8)[0] - first)),
        ]

    w.coarse["Tables::fill"].postcondition = lambda c: {}
    w.refine(
        "Tables::fill",
        lambda c: {"counts": And([And(a == b, ULE(a, size(c))) for a, b in zip(counts(c), before(size(c)))])},
        lambda c: finishing(c.state, c, 8 * size(c)),
        cuts=cuts,
        uses=["finished_row"],
        given=lambda c: earlier(0) == 0,
    )
    only = lambda c: d.row(select(c["code"], c.old["codes"]["rows"]), 0, 0, address)
    w.refine(
        "Tables::set_only",
        lambda c: {},
        lambda c: {"exact": w.all_rows(c.state, kind, lambda at, it, _: And(at == 0, it == only(c)))},
    )
    return w


def without(conditions, name):
    return lambda c: {a: b for a, b in conditions(c).items() if a != name}


def functions():
    yield from for_all_processors(Exact)
    for kind in KINDS:
        yield from for_all_processors(partial(tables, kind=kind))
