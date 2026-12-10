"""The Rust for Huffman codes does what `zstd_rfc.py` says, as long as its input does not change."""

import re
from functools import partial

from z3 import And, BitVecVal, Extract, If, LShR, Or, ULE, simplify

from prover.ir.engine import Loops, Note
from prover.ir.modular import Snapshot, Spec, constant_array
from prover.values import Value

from . import zstd_literals_exact as exact
from . import zstd_rfc as rfc
from . import zstd_rust_literals as coarse
from .zstd_literals_exact import LOADED, marked
from .zstd_rust import for_all_processors, module
from .zstd_rust_exact import extended, padded, refine_load
from .zstd_sequences import pick, wide


class Loads(coarse.Streams):
    def __init__(self, arch):
        super().__init__(arch, 4)
        self.coarse, self.specs, zero = self.specs, {}, BitVecVal(0, 64)
        is_padded = refine_load(self, self.borrowed["src"])
        self.refine(
            "load bits",
            lambda c: {"head": c["head"] == padded(zero)},
            lambda c: {"exact": c.result.term == marked(padded(c["lowest"] >> 3), c["lowest"])},
            given=lambda c: And(is_padded(zero), is_padded(c["lowest"] >> 3)),
        )


class Lanes(exact.Trace, Loads):
    word, start, counts = map(staticmethod, [padded, lambda lowest: lowest >> 3, lambda position: True])

    def __init__(self, arch, name):
        super().__init__(arch)
        lanes, lookups, early, width = map(int, re.findall(r"\d+", name))
        self.rows, self.log = [self.rows, self.pairs][width - 1].original, self.at_first(["log", "pair_log"][width - 1])
        self.trace(lanes, width)
        log_max, in_stage = LOADED // (lookups + early), lambda lane, at: simplify(at + lane * self.stage_len)
        step, first = lookups * width, lambda c: [it - LOADED for it in c.old["positions"]["all"]]

        def are_at(positions, frontier, at):
            lanes = [(it, in_stage(it, at)) for it in self.all]
            return And([And(frontier[f"stages{a}"] == b, positions[a] == self.position[a](b)) for a, b in lanes])

        def begin(c):
            for lane, it in enumerate(first(c)):
                notes = self.loaded_from(lane, it, marked(padded(it >> 3), it))
                c.state.ghosts |= {name: Value.of(term) for name, term in notes.items()}
            return True

        def in_step(s, at, lookups):
            loads, lowest, bits = [self.load(s, it) for it in self.all], s.lanes("lowest", 8), s.lanes("bits", 8)
            facts = [
                And(a == d, b == marked(padded(d >> 3), d), e == b << c) for (a, b, c), d, e in zip(loads, lowest, bits)
            ]
            facts += [ULE(used, lookups * log_max) for *_, used in loads]
            return {"exact": And(*facts, are_at([a + LOADED - c for a, _, c in loads], s, at))}

        def rounds(s, c):
            done, count = s.lanes("for", 8)
            went_down = self.went_down(first(c), s.lanes("lowest", 8), 64 * done)
            return {"round": And(ULE(done, count), s["out"] == c["0"] + done * step, went_down)} | in_step(
                s, s["out"], lookups
            )

        def looking_up(s):
            done = s.lanes("for", 8)[0]
            return in_step(s, s["out"] + done * width, done)

        def reloaded(s):
            lowest = s.lanes("lowest", 8)[lane := s["next lane"].as_long()]
            lengths = [s[f"length{it}"] for it in range(early)]
            s.assume(early < 2 or exact.shifts_add_up(marked(padded(lowest >> 3), lowest), *lengths[::-1]))
            notes = self.loaded_from(lane, lowest, marked(padded(lowest >> 3), lowest), sum(lengths, BitVecVal(0, 64)))
            return notes | {"next lane": s["next lane"] + 1}

        each = lambda s: [s.lanes("for", 8)[0] == it for it in range(early, lookups + 1)]
        self.specs, to_go = {}, lambda s: ~s.lanes("for", 8)[0]
        self.specify(
            Spec(
                name,
                self.function(coarse.FILE, name),
                self.source
                | {"positions": coarse.words(lanes), "0": self.borrowed["stages0"], "wanted": coarse.words(4)},
                lambda c: {
                    "log": And(self.log != 0, ULE(self.log, log_max)),
                    "positions": self.are_in_source(c.old["positions"]["all"], 0),
                    "room": And(
                        ULE(c["rounds"], self.stage_len), self.stages.parts[0].holds(c["0"], c["rounds"] * step)
                    ),
                    "exact": are_at(c.old["positions"]["all"], c.old, c["0"]),
                },
                lambda c: {
                    "exact": are_at(c.new["positions"]["all"], c.new, c.state["end"]),
                    "end": c.state["end"] == c["0"] + c["rounds"] * step,
                },
                {"positions": ["all"]},
                self.stages.parts[:lanes],
                cuts=lambda c: [
                    Loops(
                        "for round in 0..rounds",
                        partial(rounds, c=c),
                        to_go,
                        note=lambda s: {"end": s["out"], "next lane": BitVecVal(0, 8)},
                    ),
                    Note("bits[lane] = loaded;", note=reloaded),
                    Loops("for lookup in EARLY..", looking_up, to_go, each, {"for": [range(0, 8, 8)]}),
                ],
                uses=["exact load", "exact load bits"],
                options=self.coarse["decode_some<4>"].options
                | {"lemmas": [exact.shifts_add_up, exact.index_is_on_top], "needs_congruence": False},
                given=begin,
            )
        )

    def store(self, lane, s, address, value):
        super().store(lane, s, address, value)
        s.ghosts |= {"length0": Value.of(wide(self.row(s["row"]) & 255)), "length1": s.ghosts.get("length0", value)}


class Builders(coarse.Builders):
    def __init__(self, arch):
        super().__init__(arch, constant_array)
        self.coarse, self.specs = self.specs, {}
        for log in range(1, self.constants["LOG_MAX"] + 1):
            self.refine(f"HuffmanTable::fill/{log}", lambda c: {}, partial(self.has_lengths, log))
        self.refine("HuffmanTable::add_pairs", lambda c: {"no pairs": self.at_first("pair_log") == 0}, self.has_pairs)

    def read(self, s, cells, index):
        return wide(cells.read(s, Extract(cells.bits - 1, 0, cells.cell_size * index)).term)

    def are_codes(self, s, size, log, borders):
        """In the order of the lists."""
        starts = [self.read(s, self.lists[1], BitVecVal(it, 64)) for it in range(16)]

        def is_code(at, row):
            by = self.shorter_by(at, borders)
            index = pick(starts, by + 1) + LShR(at - pick(borders, by), by + 1)
            return wide(row) == log - by | self.read(s, self.lists[0], index) << 8

        return self.are_set(s, self.rows, size, is_code)

    def has_lengths(self, log, c):
        now = Snapshot(c.state, self.table, self.anchor)
        weights = [self.read(c.state, self.lists[2], BitVecVal(it, 64)) for it in range(256)]
        lengths = [wide(a) == log + 1 - b & 255 for a, b in zip(now["lengths_by_symbol"], weights)]
        return {"exact": If(c.is_true, And(now["log"] == log, *lengths), now["log"] == 0)}

    def are_pairs(self, s, count, pair_log, filler):
        """Zeros follow the index."""

        def is_pair(at, pair):
            look_up = lambda position: self.read(
                s, self.rows, rfc.huffman_index(at << 14, position, self.at_first("log"))
            )
            second = look_up(16 + pair_log - ((first := look_up(16 + pair_log)) & 255))
            second = If((first & 255) + (second & 255) <= pair_log, second, filler << 8)
            return wide(pair) == (first & 255) + (second & 255) | first >> 8 << 16 | second >> 8 << 24

        return {"exact": self.are_set(s, self.pairs, 4 * count, is_pair)}

    def has_pairs(self, c):
        now, old = Snapshot(c.state, self.table, self.anchor), self.lengths_at_first
        log, filler = wide(now["pair_log"]), now["fillers"][0]
        lengths = [b == If(filler == at, 0, a) for at, (a, b) in enumerate(zip(old, now["lengths_by_symbol"]))]
        is_unused = And(
            wide(pick(old, filler)) > self.at_first("log"), *(it == filler for it in now["fillers"]), *lengths
        )
        return {"filler": Or(log == 0, is_unused)} | self.are_pairs(
            c.state, If(log == 0, 0, 1 << log), log, wide(filler)
        )

    def pair_cuts(self, borders, c):
        searching, symbols, copying, counting, summing = super().pair_cuts(borders, c)
        are_pairs = lambda s, done=0: self.are_pairs(s, s["start"] + done, wide(s["log"]), wide(LShR(s["alone"], 24)))
        is_last = lambda at, it, s: Or(
            at < 4 * (s["start"] - (1 << wide(s["log"] - (s["last"] & 63)))), is_first(at, s)
        )
        row = lambda at, s: self.read(
            s, self.rows, rfc.huffman_index(at << 14, 16 + wide(s["log"]), self.at_first("log"))
        )
        is_first = lambda at, s: wide(s["last"]) == row(at, s) & 255 | row(at, s) >> 8 << 16
        last = lambda s: {"exact last": self.are_set(s, self.pairs, 4 * s["start"], partial(is_last, s=s))}
        return [
            searching,
            extended(symbols, lambda s: are_pairs(s) | last(s)),
            extended(copying, lambda s: are_pairs(s, s.lanes("for", 8)[4]) | last(s)),
            extended(counting, lambda s: are_pairs(s, s.lanes("for", 8)[0])),
            summing,
        ]


def functions():
    yield from for_all_processors(Loads)
    yield from for_all_processors(Builders)
    for arch in ("x64", "arm64"):
        names = {module(arch).function(it).source_name for it in module(arch).bodies}
        for name in sorted(filter(re.compile(r"decode<\d, \d, \d, \d>").fullmatch, names)):
            yield from ((f"{arch}:{a}", b) for a, b in Lanes(arch, name).functions())
