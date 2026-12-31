"""The code of `zstd_literals.py` and `zstd_checksum.py` does what `zstd_rfc.py` says, if its input does not change."""

from functools import partial

from z3 import And, BitVec, BitVecSort, BitVecVal, Concat, Function, If, Implies, LShR, Or, UGE, ULE, ULT, simplify

from prover import x64
from prover.contents import Words
from prover.engine import Cut, extended
from prover.memory import Tape
from prover.values import Value, select, trailing_zeros

from . import zstd_checksum, zstd_literals
from . import zstd_rfc as rfc
from .zstd_sequences import wide

LOADED = 57


def marked(word, lowest):
    return word << (~lowest & 7) | 1


def shifts_add_up(word, first, second):
    return Implies(And(ULT(first, 64), ULT(second, 64)), word << first << second == word << first + second)


def index_is_on_top(word, lowest, used, log):
    index = rfc.huffman_index(word, LOADED + (lowest & 7) - used, log)
    fits = And(UGE(log, 1), ULE(log, 16), ULE(used, LOADED - log))
    return Implies(fits, LShR(marked(word, lowest) << used, 64 - log) == index)


class Trace:
    """Of lanes, which look up `rows` by `log` bits and write to `stages`."""

    def trace(self, lanes, width):
        self.width, self.all = width, range(lanes)
        # By the address in the stage.
        self.position = [Function(f"position{it}", BitVecSort(64), BitVecSort(64)) for it in self.all]
        self.symbols = Function("symbols", BitVecSort(64), BitVecSort(8 * width))
        self.row = self.rows.at = Function("row", BitVecSort(64), BitVecSort(16 * width))
        self.rows.row, self.rows.invariant = self.look_up, lambda row, _: ULT(wide(row & 255) - 1, self.log)
        for lane, it in zip(self.all, self.stages.parts):
            it.store = partial(self.store, lane)

    def look_up(self, s, address):
        s.ghosts["row"] = Value.of(address)
        return self.row(address)

    def load(self, s, lane):
        """From where, what, and how many bits of it are used."""
        return [s.ghosts[f"{it}{lane}"].term for it in ("lowest", "loaded", "used")]

    def loaded_from(self, lane, lowest, loaded, used=BitVecVal(0, 64)):
        return {f"lowest{lane}": lowest, f"loaded{lane}": loaded, f"used{lane}": used}

    def decodes(self, position, to, start, unread, row):
        """With any word that has all the bits."""
        index, is_near = rfc.huffman_index(self.word(start), unread, self.log), ULT(start + (1 << 60), 1 << 61)
        has_bits = And(position(to) == 8 * start + unread, ULE(self.log, unread), ULE(unread, 64), is_near)
        before, after, parts = position(to), position(to + self.width), Value.of(self.row(row))
        is_next = And(self.symbols(to) == parts[self.width :].term, after == before - wide(parts[:1].term))
        return And(after <= before, Implies(And(has_bits, row == self.rows.base + self.rows.row_size * index), is_next))

    def store(self, lane, s, address, value):
        stage, (lowest, loaded, used), row = self.stages.parts[lane], self.load(s, lane), s.ghosts["row"].term
        start, length = self.start(lowest), wide(self.row(row) & 255)
        s.require("what is right stays", And(address == s[stage], len(value) == self.width))
        Tape.store(stage, s, address, value)
        s.assume(self.decodes(self.position[lane], address, start, LOADED + (lowest & 7) - used, row))
        s.assume(index_is_on_top(self.word(start), lowest, used, self.log))
        s.assume(shifts_add_up(loaded, used, length))
        is_right = value.term == self.symbols(address)
        s.require("the symbols are right", Implies(self.counts(self.position[lane](address)), is_right))
        s.ghosts |= {f"used{lane}": Value.of(used + length), stage.name: Value.of(address + self.width)}


class Lanes(Trace, zstd_literals.Lanes):
    def __init__(self, image, lanes, width, step):
        super().__init__(image, lanes, width, step)
        assert self.loaded == LOADED
        self.src, self.log_max = Words("src"), image.values["QUICK_LOG"]
        self.trace(lanes, width)

    def counts(self, position):
        """What is decoded below means nothing."""
        return position >= LOADED

    def start(self, lowest):
        return LShR(lowest, 3)

    def word(self, start):
        return self.src.word(self.src.base + start)

    def is_at(self, lane, address, lowest, used):
        position = self.position[lane](simplify(address + lane * self.stage_len))
        return If(lowest < 0, position < LOADED, position == lowest + LOADED - used)

    def in_step(self, s, lane, done, lookups):
        """With so many bytes of this round, and so many lookups since the load."""
        (lowest, loaded, used), at = self.load(s, lane), s["rcx"] + done
        is_loaded = If(lowest < 0, loaded & 1 == 1, loaded == marked(self.word(self.start(lowest)), lowest))
        has_bits = And(s[x64.GPRS[8 + lane]] == loaded << used, is_loaded, ULE(used, lookups * self.log_max))
        is_written = s[self.stages.parts[lane]] == at + lane * self.stage_len
        return {f"exact lane {lane}": And(has_bits, is_written, self.is_at(lane, at, lowest, used))}

    def is_through(self, s):
        return Or(self.out == self.end, s["rcx"] == self.end)

    def has_more(self, s):
        return Or(self.out == self.end, s["rcx"] != self.end)

    def changing(self, *lanes):
        return [it for lane in lanes for it in (x64.GPRS[8 + lane], f"loaded{lane}", f"used{lane}")]

    def kernel(self, name, *rest):
        more = self.exact_4() if name == "decode_4" else self.exact_8()
        options = {"name": f"exact {name}", "lemmas": [shifts_add_up, index_is_on_top], "needs_congruence": False}
        return extended(super().kernel(name, *rest), *more, **options)

    def begin(self, s, lowest):
        s.ghosts |= {"row": Value.zero(8), "lookups": Value.zero(1), "reloaded": Value.zero(8)}
        for lane in self.all:
            s.ghosts |= {a: Value.of(b) for a, b in self.loaded_from(lane, lowest[lane], s[x64.GPRS[8 + lane]]).items()}

    def exact_4(self):
        lowest = lambda s, lane: s[x64.GPRS[12 + lane]]

        def all_in_step(s):
            facts = {"exact loads": And(self.has_more(s), *(self.load(s, it)[0] == lowest(s, it) for it in self.all))}
            return facts | {a: b for it in self.all for a, b in self.in_step(s, it, 0, 3).items()}

        def enter(s):
            self.begin(s, self.first)
            return all_in_step(s)

        def loading(lane):
            word = lambda s: self.word(self.start(lowest(s, lane))) << (~lowest(s, lane) & 7)
            is_word = lambda s: Implies(lowest(s, lane) >= 0, s["rdx"] == word(s))
            invariant = lambda s: {"exact word": And(s.ghosts["reloaded"].term == s["rdx"] | 1, is_word(s))}
            given = lambda s: shifts_add_up(
                s["rdx"] | 1, s["rax"] & 255, wide(self.row(s["rsi"] + 2 * s[f"r{8 + lane}"]) & 255)
            )
            return Cut(f"4{lane}", invariant, notes=lambda s: {"reloaded": s["rdx"] | 1}, given=given)

        def loaded(lane, at):
            def notes(s):
                old, _, used = self.load(s, lane)
                return self.loaded_from(
                    lane, lowest(s, lane), s.ghosts["reloaded"].term, used - (old - lowest(s, lane))
                )

            return Cut(at, lambda s: self.in_step(s, lane, 2, 2), forget=self.changing(lane), notes=notes)

        def postcondition(s):
            ends = [self.is_at(it, s["rcx"], lowest(s, it), trailing_zeros(s[x64.GPRS[8 + it]])) for it in self.all]
            return {"exact ends": And(*ends, self.is_through(s))}

        behind = ["tzcnt rdx, r9", "tzcnt rdx, r10", "tzcnt rdx, r11", "mov byte ptr [rcx + 2], ah"]
        return enter, [Cut("2", all_in_step), *map(loading, self.all), *map(loaded, self.all, behind)], postcondition

    def exact_8(self):
        lowest = lambda s, lane: s.on_stack(8 * (7 - lane))
        are_written = lambda s: [s[it] == s["rcx"] + at * self.stage_len for at, it in enumerate(self.stages.parts)]

        def enter(s):
            self.begin(s, self.first)
            return {
                "exact": And(
                    *are_written(s), *(self.is_at(it, s["rcx"], self.first[it] - LOADED, 0) for it in self.all)
                )
            }

        def between_rounds(s):
            are_at = [self.is_at(it, s["rcx"], lowest(s, it), trailing_zeros(s[x64.GPRS[8 + it]])) for it in self.all]
            return {"exact": And(*are_written(s), *are_at, self.has_more(s))}

        def loaded(lane):
            notes = lambda s: self.loaded_from(lane, lowest(s, lane), s[x64.GPRS[8 + lane]])
            return Cut(f"4{8 + lane}", lambda s: self.in_step(s, lane, 0, 0), notes=notes)

        def looked_up(s):
            count = s.ghosts["lookups"].term.as_long()
            lanes = [self.in_step(s, it, self.width * (count - bool(it)), count - bool(it)) for it in self.all]
            return {a: b for it in lanes for a, b in it.items()}

        def postcondition(s):
            ends = [
                (s[x64.GPRS[8 + it]], self.position[it](simplify(s["rcx"] + it * self.stage_len))) for it in self.all
            ]
            return {"exact ends": And(self.is_through(s), *(If(b < LOADED, a < LOADED, a == b) for a, b in ends))}

        count = lambda s: {"lookups": s.ghosts["lookups"].term + 1}
        cuts = [Cut("2", between_rounds, notes=lambda s: {"lookups": BitVecVal(0, 8)}), *map(loaded, self.all)]
        return (
            enter,
            cuts + [Cut("shrx rax, r9, rbx", looked_up, forget=self.changing(*self.all), notes=count)],
            postcondition,
        )


class Vector(Tape):
    def store(self, state, address, value):
        state.require("it is the first", address == self.floor)
        super().store(state, address, value)
        state.ghosts["stored"] = value


def compact(*arguments):
    kernel = zstd_literals.compact(*arguments, partial(Words, word_size=1), Vector)
    pairs, fillers = ([it.word(simplify(it.base + at)) for at in range(16)] for it in kernel.regions[:2])

    def postcondition(s):
        len_, facts = BitVecVal(0, 64), []
        for at, it in enumerate(pairs):
            is_kept = at % 2 == 0 or it != fillers[0]
            facts.append(Implies(is_kept, select(len_, s.ghosts["stored"].lanes(1)) == it))
            len_ += rfc.If(is_kept, 1, 0)
        return {"exact bytes": And(facts), "exact count": 16 - s[kernel.results[0]] == len_}

    enter = lambda s: {"one filler": And([it == fillers[0] for it in fillers])}
    return extended(kernel, enter, [], postcondition, name=f"exact {kernel.name}", needs_congruence=False)


def halves_multiply(low, high, by_low, by_high):
    exact = (low + high * (1 << 32)) * (by_low + by_high * (1 << 32))
    return exact == (high * by_low + by_high * low) * (1 << 32) + by_low * low


def shift_multiplies(it):
    return it * (1 << 32) == it << 32


def with_avx2(*arguments):
    kernel = zstd_checksum.with_avx2(*arguments, partial(Words, word_size=4))
    (src, products), low, high = kernel.regions, BitVec("low", 32), BitVec("high", 32)
    # By the address of a word.
    lane, product = (Function(it, BitVecSort(64), BitVecSort(64)) for it in ("lane", "product"))
    are_at = lambda s, at: {
        "exact lanes": And([s[it] == lane(simplify(at + 8 * i)) for i, it in enumerate(kernel.results)])
    }

    def multiplies(at):
        facts = []
        for it in (at + 8 * i for i in range(16)):
            a, b, c, d = halves = list(map(wide, [src.word(it), src.word(it + 4), low, high]))
            facts += [product(it) == (a + b * (1 << 32)) * (c + d * (1 << 32)), halves_multiply(*halves)]
            facts.append(shift_multiplies(b * c + d * a))
        return And(facts)

    def enter(s):
        s["rdx"] = Concat(high, low)
        s.assume(multiplies(src.base))
        return are_at(s, src.base)

    def invariant(s):
        words = [it == product(simplify(s["rsi"] - 128 + 8 * i)) for i, it in enumerate(s.field(products, "words"))]
        return are_at(s, s["rsi"] - 128) | {"exact products": And(words)}

    def given(s):
        words = [s["rsi"] - 128 + 8 * i for i in range(16)]
        return And(
            multiplies(s["rsi"]),
            *(lane(it + 32) == rfc.checksum_round(lane(it), product(it), s["rcx"]) for it in words),
        )

    def stripe(at):
        return Cut(
            f"add r8, qword ptr [rdi + {at:#x}]", lambda s: are_at(s, s["rsi"] - 128 + at), forget=kernel.results
        )

    postcondition = lambda s: are_at(s, s["rsi"] - 128) | {"exact end": s["rsi"] == src.end}
    options = {"name": "exact with_avx2", "lemmas": [halves_multiply, shift_multiplies], "needs_congruence": False}
    return extended(
        kernel, enter, [Cut("2", invariant, given=given), *map(stripe, [32, 64, 96])], postcondition, **options
    )


def kernels():
    yield from zstd_literals.kernels(Lanes, compact)
    yield from zstd_checksum.kernels(with_avx2)
