"""`src/highway/unzstd/literals.rs` and `checksum.rs`"""

import re
from functools import cache, partial, reduce

from z3 import And, BitVec, BitVecVal, Bool, Extract, If, Implies, LShR, Not, Or, Sum, UGE, ULE, ULT

from prover import memory
from prover.ir.engine import Cut, Loops, Note
from prover.ir.memory import Bytes, Cells, ForAll, Region, Unknown
from prover.ir.modular import Borrowed, Place, Record, Shape, Snapshot, Spec, array
from prover.ir.semantics import undefined
from prover.values import Value, formula

from . import zstd_checksum, zstd_literals
from .zstd_literals import FILE, POSITION_MIN
from .zstd_rust import ZstdWorld, fold, for_all_processors, is_tape, specify_load
from .zstd_sequences import pick, wide

# For so many literals, positions do not wrap around.
LEN_MAX = 1 << 40
# How far they go down: with a call of a kernel, with a turn of the outermost loop, and below 0 with a guess.
BATCH_BITS, TURN_BITS, GUESS_BITS = 1 << 17, 1 << 21, 1 << 35


@cache
def assembly(module, arch):
    return [it for it in module.kernels() if it.isa.__name__.endswith(arch)]


def rely_on(w, module):
    for name, kernel in {it.code.name: it for it in assembly(module, w.arch)}.items():
        [site] = [it for it in module.SITES if it.name == name.partition("<")[0]]
        yield w.rely_on(name.partition(":")[2], site, [kernel])


def words(count):
    return Shape(8 * count, 8, {"all": (0, 8, count)})


class Huffman(ZstdWorld):
    def __init__(self, arch, kind):
        """With rows of a kind of region."""
        super().__init__(arch)
        self.constants = assembly(zstd_literals, arch)[0].image.values
        self.table = self.shape("literals::HuffmanTable", {"lengths_by_symbol": 1, "fillers": 1})
        self.anchor = memory.Region("table", align=self.table.align).base
        parts = [kind(self, name, *self.table.fields.pop(name)) for name in ("rows", "pairs")]
        rest = undefined(self.table.size)
        for name in self.table.fields:
            for at, size in self.table.cells(name):
                rest.bytes[at : at + size] = Value.of(BitVec(f"{name}+{at}", 8 * size)).bytes
        parts.append(Record(parts[1].stop, self.table, rest[parts[1].stop :], parts[0].is_writable))
        self.add(Region("table", *parts, align=self.table.align)).region.anchor = self.anchor
        self.rows, self.pairs, _ = parts
        self.lengths_at_first = [rest[at : at + 1].term for at, _ in self.table.cells("lengths_by_symbol")]

    def at_first(self, name):
        at, size = self.table.fields[name]
        return wide(BitVec(f"{name}+{at}", 8 * size))

    def has_numbers(self, field):
        log, pair_log, useful = field("log"), field("pair_log"), field("pair_yield")
        return {
            "logs": And(ULE(log, self.constants["LOG_MAX"]), ULE(pair_log, self.constants["QUICK_LOG"])),
            "yield": Or(log == 0, And(UGE(useful, 128), ULE(useful, 256))),
            "step": field("step") != 0,
        }


def set_rows(w, name, start, size):
    table = memory.Table(name, {"rows": 2, "pairs": 4}[name], None, 1, lambda row, _: True)
    table.base = w.anchor + start
    log = w.at_first({"rows": "log", "pairs": "pair_log"}[name])
    w.facts[f"{name} are set"] = table.end == table.base + If(log == 0, 0, table.row_size << log)
    return Borrowed(start, start + size, table)


class Streams(Huffman):
    def __init__(self, arch, count):
        super().__init__(arch, set_rows)
        self.count, self.stage_len = count, self.constants["STAGE_LEN"]
        self.src, self.tape = memory.Hostile("src"), memory.Tape("tape")
        self.shares = [memory.Tape(f"share{it}") for it in range(count)]
        self.symbols = {it: memory.Hostile(f"symbols for {it}") for it in ("bits_of", "skip", "accept")}
        for it in (self.src, self.tape, *self.shares, *self.symbols.values()):
            self.add(Place(it))
        self.add_vec()
        self.stages = memory.Tapes("stages", 8, self.stage_len)
        parts = [
            Borrowed(at * self.stage_len, (at + 1) * self.stage_len, it) for at, it in enumerate(self.stages.parts)
        ]
        self.add(Region("stages", *parts)).region.anchor = self.stages.base
        self.facts |= self.has_numbers(self.at_first) | {
            f"{it.name} may be written": it.floor == it.base for it in self.tapes
        }
        self.facts["no overflow"] = And(ULE(self.src.size, 1 << 50), arch != "x64" or self.stages.end >= 0)
        for it in (self.tape, *self.shares):
            self.keep_apart(it, self.stages), self.keep_apart(it, self.symbols["accept"])
        self.means("src.base", self.src.base), self.means("src.end", self.src.end)
        self.means("stages.base", self.stages.base)
        self.streams = self.shape(
            f"literals::Streams<{count}>",
            dict.fromkeys("src starts positions outs lens".split(), 8),
            points={"outs": [self.borrowed[it.name] for it in self.shares]},
            fixed={"table": self.anchor, "src": [self.src.base, self.src.size]},
        )
        self.source = {"self": self.anchor, "src.0": self.src.base, "src.1": self.src.size}
        self.assembly = list(rely_on(self, zstd_literals))
        specify_load(self, self.src)
        self.specify_symbols()
        self.specify_lanes()
        self.specify_streams()

    def are_in_source(self, positions, slack):
        return And([And(it >= POSITION_MIN + slack, it <= 8 * self.src.size) for it in positions])

    def went_down(self, old, new, most):
        return And([And(b <= a, ULE(a - b, most)) for a, b in zip(old, new)])

    def are_staged(self, frontier, lanes, count):
        return And([ULE(self.stages.parts[it].base + count, frontier[f"stages{it}"]) for it in lanes])

    def have_room(self, q, frontier):
        shares = zip(self.shares, q["outs"], q["lens"])
        is_rest = lambda it, out, len_: And(
            ULE(it.base, out), ULE(out, frontier[it.name]), ULE(out, it.end), len_ == it.end - out
        )
        return {"set": self.at_first("log") != 0, "room": And([is_rest(*it) for it in shares])}

    def specify_symbols(self):
        def specify(name, parameters, slice_, *conditions, **options):
            borrows = lambda c: {self.symbols[name]: (slice_(c)[0], slice_(c)[0] + slice_(c)[1])}
            function = self.function(FILE, f"{name}(<{self.count}>)?")
            self.specify(Spec(name, function, parameters, *conditions, borrows=borrows, **options))

        given = lambda it: {"self": self.anchor, "symbols.0": self.symbols[it].base, "symbols.1": self.symbols[it].size}
        slice_, are_few = lambda c: (c["symbols.0"], c["symbols.1"]), lambda len_: ULE(len_, self.stage_len)
        specify(
            "bits_of",
            given("bits_of"),
            slice_,
            lambda c: {"few": are_few(c["symbols.1"])},
            lambda c: {"sum": ULE(c.result.term, 255 * c["symbols.1"])},
            cuts=lambda c: [fold(lambda s: {"sum": ULE(s["acc"], 255 * s["i"])})],
        )

        def skipped(c, position, index):
            return {
                "within": And(ULE(c["_3.1"], index), ULE(index, c["symbols.1"])),
                "went down": self.went_down([c["_3.0"]], [position], 255 * (index - c["_3.1"])),
            }

        specify(
            "skip",
            given("skip"),
            slice_,
            lambda c: skipped(c, c["_3.0"], c["_3.1"])
            | {"few": are_few(c["symbols.1"]), "position": self.are_in_source([c["_3.0"]], 0)},
            lambda c: skipped(c, *c.result.lanes(8)),
            cuts=lambda c: [Loops("while ", lambda s: skipped(c, s["position"], s["index"]), lambda s: ~s["index"])],
            uses=["bits_of"],
        )
        symbols = self.symbols["accept"]

        def has_accepted(c):
            old, new, (len_, start) = c.old["self"], c.new["self"], (c.old["_3"]["__0"][1], c.old["_3"]["__1"])
            facts = self.have_room(new, c.new)
            for i in range(self.count):
                (was_left, left), (was_at, at) = ((old[it][i], new[it][i]) for it in ("lens", "positions"))
                moves = Implies(And(was_left != 0, start == 0, len_ != 0), left != was_left)
                has_it = And(ULE(left, was_left), moves, at <= was_at, Or(at == was_at, at >= c["position"]))
                facts[f"stream {i}"] = If(c["stream"] == i, has_it, And(left == was_left, at == was_at))
            return facts

        def accept_cuts(c):
            share = lambda: self.shares[c["stream"].as_long()]
            first, start = lambda: c.old["self"]["outs"][c["stream"].as_long()], lambda: c.old["_3"]["__1"]
            written = lambda s: And(ULE(s["out"], s[share()]), ULE(s[share()], share().end))

            def one_by_one(s):
                return {
                    "room": And(ULE(first(), s["out"]), written(s), s["left"] == share().end - s["out"]),
                    "within": And(ULE(start(), s["index"]), ULE(s["index"], symbols.size)),
                    "moves": Or(start() != 0, s["index"] == 0, s["out"] != first()),
                }

            def compacting(s):
                at, end = s.lanes("for", 8)
                return {
                    "pairs": And(ULE(symbols.base, at), ULE(at, end), (end - at) & 15 == 0),
                    "room": And(ULE(s["from"], s["out"]), written(s), share().holds(s["out"], end - at)),
                }

            return [
                Loops("while left != 0", one_by_one, lambda s: ~s["index"]),
                Loops("for pairs in some", compacting, lambda s: ~s.lanes("for", 8)[0]),
            ]

        specify(
            "accept",
            {
                "self": self.streams,
                "_3": self.shape("(&[u8], usize)", {"__0": 8}, fixed={"__0": [symbols.base, symbols.size]}),
            },
            lambda c: c.old["_3"]["__0"],
            lambda c: self.have_room(c.old["self"], c.old)
            | {"few": are_few(symbols.size), "within": ULE(c.old["_3"]["__1"], symbols.size)}
            | {"position": self.are_in_source([c["position"]], 0)},
            has_accepted,
            {"self": ["outs", "lens", "positions"]},
            self.shares,
            [{"stream": it} for it in range(self.count)],
            accept_cuts,
            ["bits_of", "asm compact"],
        )

    def specify_lanes(self):
        def rounds(s, c):
            lanes, lookups, _, width = map(int, re.findall(r"\d+", s.frame.function.source_name))
            (done, count), first = s.lanes("for", 8), [
                it - self.constants["LOADED"] for it in c.old["positions"]["all"]
            ]
            return {
                "in step": And(ULE(done, count), s["out"] == s["0"] + done * lookups * width),
                "written": self.are_staged(s, range(lanes), s["out"] - self.stages.base),
                "went down": self.went_down(first, s.lanes("lowest", 8), 64 * done),
            }

        dead = ["_ => (self.pairs", "1 => (self.rows", "let length = put(", "wrapping_shl(length)", "0..EARLY"]

        def specify(name, lanes, stages, start, count, more, has_loop=True):
            def has_decoded(c):
                end = c.result.term
                return {
                    "as many as wanted": And(ULE(start(c) + c[count], end), ULE(end, start(c) + c[count] + 9)),
                    "written": self.are_staged(c.new, range(lanes), end),
                    "went down": self.went_down(c.old["positions"]["all"], c.new["positions"]["all"], BATCH_BITS),
                }

            loop = lambda c: Loops("for round in 0..rounds", lambda s: rounds(s, c), lambda s: ~s.lanes("for", 8)[0])
            self.specify(
                Spec(
                    name,
                    self.function(FILE, name),
                    self.source | {"positions": words(lanes), stages: self.stages.base, "wanted": words(4)},
                    lambda c: {
                        "set": self.at_first("log") != 0,
                        "positions": self.are_in_source(c.old["positions"]["all"], 0),
                        "room": And([ULE(it, self.stage_len - 9) for it in (start(c), c[count], start(c) + c[count])]),
                        "written": self.are_staged(c.old, range(lanes), start(c)),
                    }
                    | more(c),
                    has_decoded,
                    {"positions": ["all"]},
                    self.stages.parts[:lanes],
                    cuts=lambda c: [loop(c)] * has_loop,
                    uses=["load", "load bits", *self.assembly],
                    options={"dead": dead},
                )
            )

        highest = 8 * self.src.size - self.constants["LOADED"]
        is_low = lambda c: {"low": And(c["lowest"] >= POSITION_MIN - TURN_BITS, c["lowest"] <= highest)}
        self.specify(Spec("load bits", self.function(FILE, "load"), self.source, is_low))
        for lanes in {self.count, 4}:
            specify(f"decode_some<{lanes}>", lanes, "_4.0", lambda c: c["_4.1"], "0", lambda c: {})
        for width in (1, 2) * (self.count == 4):
            count = self.function(FILE, f"decode_8<{width}>").parameters[-2].value
            more = lambda c, width=width: {"some": c[count] != 0} | self.can_split(width)
            specify(f"decode_8<{width}>", 8, "stages", lambda c: BitVecVal(0, 64), count, more, self.arch != "x64")

    def can_split(self, width=1):
        has_features = self.arch != "x64" or And(Bool("has bmi"), Bool("has bmi2"))
        return {"can split": And(has_features, width == 1 or self.at_first("pair_log") != 0)}

    def specify_streams(self):
        now, changes = lambda s, c: Snapshot(s, self.streams, c["self"]), {"self": ["outs", "lens", "positions"]}
        parameters = {"self": self.streams, "stages": self.stages.base, "wanted": words(4)}
        tapes = self.shares + self.stages.parts

        def can_turn(c):
            q = c.old["self"]
            starts = And([And(it >= 0, it <= 8 * self.src.size) for it in q["starts"]])
            return self.have_room(q, c.old) | {
                "starts": starts,
                "positions": self.are_in_source(q["positions"], TURN_BITS),
                "stages": self.are_staged(c.old, range(8), 0),
            }

        def is_near(position, old, most):
            return And(position <= old, Or(ULE(old - position, most), position >= -GUESS_BITS))

        def has_turned(old, new, frontier):
            return self.have_room(new, frontier) | {
                "fewer": And([ULE(b, a) for a, b in zip(old["lens"], new["lens"])]),
                "positions": And([is_near(b, a, TURN_BITS) for a, b in zip(old["positions"], new["positions"])]),
            }

        if self.count == 1:
            is_ahead = lambda s, c: {"ahead": Or(s["skipped"] == 0, c.old["self"]["positions"][0] > 0)}
            self.specify(
                Spec(
                    "decode_quarters",
                    self.function(FILE, "decode_quarters<1>"),
                    parameters,
                    lambda c: can_turn(c) | {"len": And(UGE(c["len"], 96), ULE(c["len"], 1000))},
                    lambda c: has_turned(c.old["self"], c.new["self"], c.new),
                    changes,
                    tapes,
                    cuts=lambda c: [
                        Cut("let guesses", lambda s: is_ahead(s, c), forget={"skipped": 4}, within="decode")
                    ],
                    uses=["decode_some<4>", "skip", "accept"],
                )
            )

        def chasing(s, c):
            old, new, count, first_count = c.old["self"], now(s, c), s["decoded"], s["first_count"]
            moved = [Or(a == 0, b != a) for a, b in zip(old["lens"], new["lens"])]
            guesses = zip(old["positions"], s.lanes("guesses", 8), s.lanes("passed", 8))
            calls = 30 * BATCH_BITS + (first_count - count) * BATCH_BITS
            firsts = [
                And(b <= a, ULE(a - b, TURN_BITS), ULE(30 * (a - b), calls))
                for a, b in zip(old["positions"], s.lanes("lanes", 8))
            ]
            return has_turned(old, new, s) | {
                "counts": And(ULE(count, first_count), ULT(first_count, count + 240 + 39)),
                "written": And(self.are_staged(s, range(4), first_count), self.are_staged(s, range(4, 8), count)),
                "passed": And([ULE(it, count) for it in s.lanes("passed", 8)]),
                "guesses": And(
                    [And(b <= a, Or(ULE(a - b, 255 * n), b >= -GUESS_BITS // 2 - 255 * n)) for a, b, n in guesses]
                ),
                "met": And([And(ULE(a, 1), Or(a == 0, b)) for a, b in zip(s.lanes("have_met", 1), moved)]),
                "firsts": And(firsts),
            }

        def meeting(s, c):
            stream, is_last = s.lanes("for", 8)[0], UGE(s["first_count"], s["decoded"] + 240)
            are_over = [Implies(And(is_last, ULT(at, stream)), it == 1) for at, it in enumerate(s.lanes("have_met", 1))]
            return chasing(s, c) | {"given up": And(are_over), "wasted": ULE(s["wasted"], stream)}

        def guessed(s, c):
            lanes, old = s.lanes("lanes", 8), c.old["self"]["positions"]
            return {
                "count": And(s["count"] != 0, ULE(s["count"], 1000)),
                "guesses": And([And(b <= a, Or(b == a, b >= -GUESS_BITS // 2)) for a, b in zip(old, lanes[4:])]),
            }

        streams = lambda s: [s.lanes("for", 8)[0] == it for it in range(5)]
        for width in (1, 2) * (self.count == 4):
            self.specify(
                Spec(
                    f"decode_split<{width}>",
                    self.function(FILE, f"decode_split<4, {width}>"),
                    parameters,
                    lambda c, width=width: can_turn(c)
                    | self.can_split(width)
                    | {"most": And(UGE(c["most"], 300), ULE(c["most"], LEN_MAX))},
                    lambda c: has_turned(c.old["self"], c.new["self"], c.new)
                    | {
                        "moved": And([Or(a == 0, b != a) for a, b in zip(c.old["self"]["lens"], c.new["self"]["lens"])])
                    },
                    changes,
                    tapes,
                    cuts=lambda c: [
                        Cut(
                            "let (mut guesses",
                            lambda s: guessed(s, c),
                            forget={"count": 8, "lanes": [range(32, 64, 8)]},
                        ),
                        FirstTurn("let is_last_try", note=lambda s: {"decoded": s["first_count"]}),
                        Loops("let is_last_try", lambda s: chasing(s, c), lambda s: ~s["first_count"]),
                        LastLoop(
                            "for stream in 0..4",
                            lambda s: meeting(s, c),
                            lambda s: ~s.lanes("for", 8)[0],
                            streams,
                            {"for": [range(0, 8, 8)]},
                        ),
                    ],
                    uses=[f"decode_8<{width}>", "decode_some<4>", "skip", "accept"],
                )
            )

        def to_go(s, c):
            return Sum(now(s, c)["lens"]) + wide(s["splits"])

        def turning(s, c):
            q = now(s, c)
            lowest = -GUESS_BITS - TURN_BITS * (LEN_MAX + 1 - to_go(s, c))
            return self.have_room(q, s) | {
                "splits": And(ULE(s["splits"], 1), Implies(s["splits"] != 0, *self.can_split().values())),
                "lens": And(*(ULE(it, LEN_MAX) for it in q["lens"]), ULE(Sum(q["lens"]), LEN_MAX)),
                "positions": And([And(it >= lowest, it <= 8 * self.src.size) for it in q["positions"]]),
                "stages": self.are_staged(s, range(8), 0),
            }

        self.specify(
            Spec(
                "Streams::decode",
                self.function(FILE, f"decode<{self.count}>"),
                {"self": self.streams},
                lambda c: self.have_room(c.old["self"], c.old)
                | {
                    "bits": And(
                        [ULE(it, 8 * self.src.size) for it in c.old["self"]["starts"] + c.old["self"]["positions"]]
                    )
                }
                | {
                    "lens": And(
                        *(ULE(it, LEN_MAX) for it in c.old["self"]["lens"]), ULE(Sum(c.old["self"]["lens"]), LEN_MAX)
                    )
                },
                lambda c: {"written": And([UGE(c.new[it.name], it.end) for it in self.shares])},
                changes,
                self.shares,
                cuts=lambda c: [Loops("let most = ", lambda s: turning(s, c), lambda s: to_go(s, c))],
                uses=[it for it in self.specs if re.match("decode_|accept", it)],
                borrows=lambda c: {
                    it: (a, a + b) for it, a, b in zip(self.shares, c.old["self"]["outs"], c.old["self"]["lens"])
                },
                owns={"stages": self.borrowed["stages0"].region},
            )
        )
        for name, tape in self.tapes_for(self.tape):
            self.specify(
                Spec(
                    f"decode_streams/{name}",
                    self.function(FILE, f"decode_streams<{self.count}>"),
                    self.source
                    | {
                        "_3": words(2 * self.count),
                        "_4": self.shape("(bun_highway::unzstd::Tape, usize)", nested={"__0": tape}),
                    },
                    lambda c: is_tape(c.old["_4"], c.old["tape"], self.vec_fields, c.old["_4"]["__1"])
                    | {"len": Or(ULE(c["0"], LEN_MAX), ULE(self.tape.size, LEN_MAX))},
                    lambda c: {"vec": self.vec_is_sound(c.state, c.new["tape"])}
                    | {"written": Implies(c.is_true, ULE(self.tape.base + c.old["_4"]["__1"] + c["0"], c.new["tape"]))},
                    tapes=[self.tape],
                    uses=["Streams::decode"],
                    options={
                        "dead": ["vec.set_len" if name == "slice" else "if let Some(vec)"] + ["{"] * (self.count == 1)
                    },
                )
            )


def unset_rows(w, name, start, size):
    return Cells(start, size, {"rows": 2, "pairs": 4}[name], False, True, name)


class Builders(Huffman):
    def __init__(self, arch, array=array):
        super().__init__(arch, unset_rows)
        symbols, starts, weights = self.lists = (
            *map(self.add, [array("symbols", 2048), array("starts", 32, 2), array("weights", 256)]),
        )
        self.counts = [BitVec(f"count{it}", 32) for it in range(16)]
        counts = self.add(Region("counts", Bytes(0, Value.join(map(Value.of, self.counts))), align=4))
        lists = {"__0": symbols, "__1": starts, "__2": counts}
        lists = self.shape("(&[u8; 2048], &[u16; 16], &[u32; 16])", fixed=lists)
        log_max = self.constants["LOG_MAX"]
        smaller = lambda s, it, values: values[1] if s.knows(UGE(*(a.term for a in values))) else s.compute(it, values)
        for log in range(log_max + 1):
            self.specify(
                Spec(
                    f"HuffmanTable::fill/{log}",
                    self.function(FILE, "fill"),
                    {"self": self.anchor, "_3": lists, "weights": weights.region.anchor}
                    | ({"log": BitVecVal(log, 32)} if log < log_max else {}),
                    lambda c, log=log: {"log": UGE(c["log"], log)} | self.has_numbers(self.at_first),
                    lambda c, log=log: self.is_sound(c.state, self.borders_for(log)),
                    cuts=partial(self.fill_cuts, log),
                    options={
                        "panics": ["let from = symbols["],
                        "dead": [""] * (log < 5),
                        "contracts": {"llvm.umin": smaller},
                    },
                )
            )
        borders = [BitVec(f"border{it}", 64) for it in range(log_max + 1)]
        self.specify(
            Spec(
                "HuffmanTable::add_pairs",
                self.function(FILE, "add_pairs"),
                {"self": self.anchor},
                partial(self.any_table, borders),
                lambda c: self.is_sound(c.state, borders),
                cuts=partial(self.pair_cuts, borders),
                options={"panics": ["len * per_byte"]},
            )
        )
        is_empty = partial(self.is_sound, borders=borders)
        self.specify_allocation(
            "HuffmanTable::allocate", self.function(FILE, "allocate"), self.table, self.anchor, is_empty
        )

    def any_table(self, borders, c):
        c.state.memory |= {it: Unknown(f"old {it.name}", None) for it in (self.rows, self.pairs)}
        return self.is_sound(c.state.copy(is_frozen=True), borders)

    def borders_for(self, log):
        """The offsets of the first rows with codes that are so many bits shorter than the longest, or more."""
        sizes = [wide(it) << at for at, it in enumerate(self.counts[: log + 1])]
        return [sum(sizes[1 : it + 1], BitVecVal(0, 64)) for it in range(self.constants["LOG_MAX"] + 1)]

    @staticmethod
    def shorter_by(at, borders):
        return reduce(lambda rest, by: If(ULE(borders[by], at), by, rest), range(len(borders)), BitVecVal(0, 64))

    def are_set(self, s, cells, size, holds=lambda at, row: True):
        """Up to an offset."""

        def is_set(at):
            row = cells.read(s, at)
            return Implies(ULT(wide(at), size), And(Not(formula(row.poison)), holds(wide(at), row.term)))

        return ForAll(cells, is_set)

    def are_codes(self, s, size, log, borders):
        return self.are_set(s, self.rows, size, lambda at, row: wide(row & 255) == log - self.shorter_by(at, borders))

    def is_sound(self, s, borders):
        now = Snapshot(s, self.table, self.anchor)
        log, pair_log = wide(now["log"]), wide(now["pair_log"])
        fit = [If(ULT(by, log), it & (2 << by) - 1 == 0, it == 2 << log) for by, it in enumerate(borders)]
        return self.has_numbers(lambda it: wide(now[it])) | {
            "set": now.is_set(*self.table.fields),
            "borders": Or(log == 0, And(*fit, *map(ULE, borders, borders[1:]))),
            "rows": self.are_codes(s, If(log == 0, 0, 2 << log), log, borders),
            "pairs": self.are_set(s, self.pairs, If(pair_log == 0, 0, 4 << pair_log)),
        }

    def fill_cuts(self, log, c):
        borders, weight, index = self.borders_for(log), lambda s: s.lanes("for", 8)[4], lambda s: s.lanes("for", 8)[0]

        def weights(s):
            size, shorter_by = pick(borders, weight(s)), s.lanes("for", 1)[64]
            is_in_step = And(s["to"] == self.anchor + size, shorter_by == Extract(7, 0, weight(s)))
            return {"in step": is_in_step, "rows": self.are_codes(s, size, log, borders)}

        def fills(s):
            size, most = s["to"] - self.anchor + 32 * index(s), pick(borders, wide(s["shorter_by"]) + 1)
            return {
                "index": ULE(*s.lanes("for", 8)),
                "rows": self.are_codes(s, If(ULT(size, most), size, most), log, borders),
            }

        cases = lambda s: [weight(s) == at for at in range(log + 1)], {"for": [range(32, 40, 8)]}
        return [
            Loops("for ((&count, &start)", weights, lambda s: ~weight(s), *cases, keeps_cases=True),
            Loops("for index in 0..count", fills, lambda s: ~index(s)),
        ] * bool(log)

    def pair_cuts(self, borders, c):
        was_set = If(self.at_first("pair_log") == 0, 0, 4 << self.at_first("pair_log"))
        starts_with = lambda pair, first: And(UGE(pair, first), pair - first & 0xFF_FFC0 == 0)

        def pairs(s, done=None):
            """Those for the last symbol, and so many for the next."""
            start, last = s["start"], s["last"]
            block = If(start == 0, 0, 1 << wide(s["log"] - (last & 63)))
            end = start if done is None else start + done
            is_last = lambda at, it: Implies(
                And(UGE(at, 4 * (start - block)), ULT(at, 4 * start)), starts_with(it, last)
            )
            is_next = lambda at, it: done is None or Implies(UGE(at, 4 * start), starts_with(it, s["first"]))
            return {
                "last": And(
                    last & 0xFF00_FFC0 == 0, If(start == 0, last == 0, ULE(last & 63, s["log"])), ULE(block, start)
                ),
                "new": self.are_set(s, self.pairs, 4 * end, lambda at, it: And(is_last(at, it), is_next(at, it))),
                "old": self.are_set(s, self.pairs, was_set),
            }

        def symbols(s):
            start, more = s["start"], wide(s["log"]) - self.at_first("log")
            block = 1 << more + self.shorter_by(2 * LShR(start, more), borders)
            return {"start": Or(start == s["size"], And(ULT(start, s["size"]), start & block - 1 == 0))} | pairs(s)

        def searching(s):
            at, end = s.words("self", 2)
            return {"in step": And(ULE(s["i"], 256), at == end - 256 + s["i"])}

        def counting(text, at):
            index = lambda s: s.lanes("for", 8)[at]
            return Loops(
                text, lambda s: {"index": ULE(*s.lanes("for", 8)[at:])} | pairs(s, index(s)), lambda s: ~index(s)
            )

        return [
            Loops("while let Some(x) = self.next()", searching, lambda s: ~s["i"]),
            Loops("while start < size", symbols, lambda s: ~s["start"]),
            counting("for (to, from) in", 4),
            counting("for index in 0..1 << left", 0),
            fold(lambda s: {"sum": ULE(wide(s["acc"]), s["i"])}),
        ]


class LastLoop(Loops):
    def places(self, function):
        return list(super().places(function))[-1:]


class FirstTurn(Note):
    """Where it jumps into a loop."""

    def places(self, function):
        for head, _ in Loops.places(self, function):
            first = min((it for it in function.order if head in function.successors(it)), key=function.order.get)
            yield first, len(function.blocks[first]) - 1


def checksum(arch):
    w, stripes, products = ZstdWorld(arch), memory.Hostile("stripes"), memory.Tape("products", size=160)
    w.add(Place(stripes))
    w.add(Region("products", Borrowed(0, 160, products))).region.anchor = products.base
    for it in rely_on(w, zstd_checksum):
        w.specify(
            Spec(
                "with_avx2",
                w.function(zstd_checksum.FILE, "with_avx2"),
                {"_1": words(4), "factors": words(2), "fours.0": stripes.base},
                lambda c: {"two or more": And(UGE(c["fours.1"], 2), ULE(c["fours.1"], LShR(stripes.size, 7)))},
                changes={"_1": ["all"]},
                uses=[it],
                owns={"products": w.borrowed["products"].region},
            )
        )
    parameters = {"lanes": words(4), "factors": words(2), "stripes.0": stripes.base, "stripes.1": LShR(stripes.size, 5)}
    function = w.function(zstd_checksum.FILE, "consume_stripes")
    w.specify(Spec("consume_stripes", function, parameters, changes={"lanes": ["all"]}, uses=list(w.specs)))
    return w


def functions():
    yield from for_all_processors(checksum)
    yield from for_all_processors(Builders)
    for count in (1, 4):
        yield from ((f"{name}/of {count}", it) for name, it in for_all_processors(lambda arch: Streams(arch, count)))
