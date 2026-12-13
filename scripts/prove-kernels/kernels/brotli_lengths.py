"""`SymbolLists` in `src/highway/brotli_decoder.rs`, and `brotli_lengths_x64.s`"""

from z3 import And, BitVec, Extract, If, Implies, LShR, Not, Or, ULE, ULT, ZeroExt

from prover import x64
from prover.buffers import Nested, Rows, Sink
from prover.build import Probe, rust_image
from prover.engine import Cut, Kernel
from prover.memory import Field, Hostile

from .brotli_machine import FEATURES, FILE, SIZE_OF_FIELD, UNIXES, WINDOWS, ascending, byte, layout, wide

CODE_LENGTH = "total_length extra_mask length min_more code_length extra_bits".split()
VALUES = (
    {it: f"SymbolLists::{it}" for it in "MAX_SYMBOLS FULL_ALPHABET SPACE".split()}
    | {f"STARTS[{i}]": f"SymbolLists::STARTS[{i}]" for i in range(17)}
    | layout("SymbolLists", ["code_lengths", "ends", "symbols"])
    | layout("CodeLength", CODE_LENGTH)
    | layout("ForLengths", "addends long_run full no_run low_six_bits numbers".split())
)


class Data:
    # To the full alphabet.
    lacking = BitVec("lacking", 64)

    def __init__(self, image):
        c = self.constants = image.values
        self.input, self.symbols, self.numbers = Hostile("input"), Sink("symbols"), Hostile("numbers")
        self.code_lengths = Rows("code_lengths", 8, lambda it, _: self.is_code_length(it), 8 - len(CODE_LENGTH))
        place = lambda name: (c[name], c[name + ".size"])
        parts = [(*place(f"SymbolLists.{it.name}"), it) for it in (self.code_lengths, self.symbols)]
        self.lists = Nested("lists", {"ends": Field(c["SymbolLists.ends"], 2, 16, True)}, parts)
        fields = {it: Field(*place(f"ForLengths.{it}")) for it in "long_run full no_run low_six_bits".split()}
        fields["addends"] = Field(c["ForLengths.addends"], 8, 16)
        address, contents = image.static("brotli_decoder::FOR_LENGTHS")
        parts = [(*place("ForLengths.numbers"), self.numbers)]
        self.for_lengths = Nested("FOR_LENGTHS", fields, parts, contents=contents)
        self.statics = {address: self.for_lengths}

    def is_code_length(self, it):
        total, mask, length, min_more, code, extra = (byte(it, self.constants[f"CodeLength.{a}"]) for a in CODE_LENGTH)
        is_length = And(extra == 0, mask == 0, min_more == 0, ULT(length, 16))
        is_repeat = And(Or(And(extra == 2, mask == 3), And(extra == 3, mask == 7)), min_more == 2, length == 0)
        return And(ULE(code, 5), total == code + extra, Or(is_length, is_repeat))

    def is_open(self, sums):
        """For more symbols."""
        return ULT(LShR(sums, 48), self.constants["FULL_ALPHABET"])

    def has_space(self, sums):
        return And(self.is_open(sums), ULT(Extract(31, 0, sums), self.constants["SPACE"]))

    def are_lists(self, s):
        facts, c = {}, self.constants
        for length, end in list(enumerate(s.field(self.lists, "ends")))[1:]:
            start = c[f"STARTS[{length}]"]
            is_set = self.symbols.is_initialized(s, self.symbols.base + 2 * start, self.symbols.base + 2 * wide(end))
            facts[f"list {length}"] = And(ascending(start, end, c["STARTS[16]"]), is_set)
        return facts

    def add_up(self, s, next_, sums):
        c, space, codes = self.constants, Extract(31, 0, sums), Extract(47, 32, sums)
        lacking = c["FULL_ALPHABET"] - c["MAX_SYMBOLS"]
        facts = {
            "next": And(ULT(next_, c["MAX_SYMBOLS"]), ULE(next_ + lacking, LShR(sums, 48))),
            "sums": And(ULE(wide(codes), next_), ULE(wide(space), next_ * (c["SPACE"] // 2))),
        }
        counts = [ZeroExt(16, end - c[f"STARTS[{length}]"]) for length, end in enumerate(s.field(self.lists, "ends"))]
        shares = [count * (c["SPACE"] >> length) * bool(length) for length, count in enumerate(counts)]
        for length, (count, share) in enumerate(zip(counts, shares)):
            facts[f"count {length}"] = And(ULE(wide(count), next_), ULE(share, space))
        fits = And(ULE(LShR(sums, 48), c["FULL_ALPHABET"]), ULE(space, c["SPACE"]))
        exact = {
            "all space": sum(shares) == space,
            "all codes": And(
                sum(counts[1:]) == ZeroExt(16, codes), ULE(wide(codes), next_), ULE(next_, LShR(sums, 48))
            ),
            "alphabet": LShR(sums, 48) - next_ == self.lacking,
        }
        return {a: Implies(self.is_open(sums), b) for a, b in facts.items()} | {
            a: Implies(fits, b) for a, b in exact.items()
        }

    def can_repeat(self, next_, sums, last_length, last_mask, run):
        return {
            "last length": ULT(last_length, 16),
            "run": Or(last_mask == 0, ULE(wide(run), next_), Not(self.is_open(sums))),
        }

    def invariant(self, s, next_, sums, last_length, last_mask, run, pending=0):
        """With so many symbols of the last run yet to be added."""
        repeats = self.can_repeat(next_ + pending, sums, last_length, last_mask, run)
        return self.are_lists(s) | self.add_up(s, next_, sums) | repeats


class ShortRuns(Data):
    first = BitVec("first", 64)

    def progress(self, s, pending=0):
        return self.invariant(s, s["r11"], s["r12"], s["r13d"], s["r14d"], s["r15d"], pending) | {
            "input": ascending(self.input.base, s["r10"], self.input.end - 1),
            "sums grow": ULE(LShR(self.first, 48), LShR(s["r12"], 48)),
        }

    def enter(self, s):
        s["rdi"], s["rsi"], s["r12"] = self.lists.base, self.for_lengths.base, self.first
        s["r10"], s["rax"] = self.input.base, self.input.end - 8
        return self.progress(s) | {"space": self.has_space(self.first), "a word": ULE(8, self.input.size)}

    def has_begun(self, s):
        return ULT(LShR(self.first, 48), LShR(s["r12"], 48))

    def postcondition(self, s):
        long_run = And(ULE(s["edx"], 5000), ULT(s["rax"], 16), self.has_space(s["r12"]))
        return self.progress(s, wide(s["edx"])) | {"long run": If(s["edx"] == 0, self.has_begun(s), long_run)}

    def cuts(self):
        left = lambda s: ~LShR(s["r12"], 48)
        has_space = lambda s: self.progress(s) | {"space": self.has_space(s["r12"])}
        word = lambda s: has_space(s) | {"begun": Or(self.has_begun(s), s["r10"] == self.input.base)}
        step = lambda s: has_space(s) | {"no more is left": ULE(left(s), s.variants["2"])}
        repeats = lambda s: self.can_repeat(s["r11"] + s["rdx"], s["r12"], s["r13d"], s["r14d"], s["r15d"])
        decoded = lambda s: repeats(s) | {"count": ascending(1, s["rdx"], 5000), "length": ULT(s["rax"], 16)}
        lengths = lambda s: [s["rax"] == it for it in range(16)]
        return [
            Cut("2", word, left, depth=0),
            Cut("mov eax, r8d", step, forget="r8 r9 r11 r12 r13 r14 r15 lists symbols".split(), depth=0),
            Cut("mov rbx, qword ptr [rsi + rax*8]", decoded, None, lengths, "rax rdx r13 r14 r15".split()),
        ]


def kernel():
    image = rust_image("x64", [Probe(FILE, VALUES, SIZE_OF_FIELD)])
    d, [code] = ShortRuns(image), image.asm_blocks(f"{FILE}:read_short_runs")
    code.features, results = FEATURES, "rax edx r8 r9d r10 r11 r12 r13d r14d r15d".split()
    # The calling convention of Windows keeps them.
    code.clobbers -= {"si", "di"}
    it = Kernel(
        "x64", x64, image, code, [d.lists, d.input], [d.enter], d.cuts(), d.postcondition, results, d.statics, 16
    )
    it.targets = ["x86_64-" + it for it in UNIXES + WINDOWS]
    # No run of zeros is long.
    it.dead_paths = ["* -> 5+5 through 2 5"]
    return it


def kernels():
    yield kernel()
