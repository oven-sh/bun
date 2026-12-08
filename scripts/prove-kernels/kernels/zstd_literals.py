"""`src/highway/unzstd/literals.rs`"""

from dataclasses import replace

from z3 import And, BitVec, BitVecVal, Extract, UGE, ULE, ULT, URem

from prover import arm64, x64
from prover.build import Probe, Site, rust_image
from prover.engine import Cut, Kernel
from prover.memory import Field, Hostile, Struct, Table, Tape, Tapes

from .zstd_sequences import slice_

FILE = "unzstd/literals.rs"
INSTANCE = """
#[unsafe(no_mangle)]
pub fn decode_streams_N(a: &HuffmanTable, b: &[u8], c: [[usize; N]; 2], d: (Tape<'_>, usize), e: usize, f: usize) -> bool {
    a.decode_streams(b, c, d, e, f)
}
"""
PROBE = Probe(
    FILE,
    {it: it for it in "STAGE_LEN LOADED LOG_MAX QUICK_LOG".split()} | {"Kept.align": "align_of::<Kept>()"},
    INSTANCE.replace("N", "1") + INSTANCE.replace("N", "4"),
)
STAGES = {"stages.base": "stages.as_ptr()"} | {f"stages{it}.floor": f"stages[{it}].as_ptr()" for it in range(8)}
ROWS_END = "self.rows_and_shift(WIDTH).0.addr() + (2 * WIDTH << 64 - self.rows_and_shift(WIDTH).1)"
IN_STAGES = {
    "frame.base": "&raw const frame",
    "rows.base": "rows",
    "rows.end": ROWS_END,
    "end": "out.addr() + count",
    "instance": "WIDTH",
}
IN_FOUR = {
    "rows.base": "self.rows.as_ptr()",
    "rows.end": ROWS_END.replace("WIDTH", "1"),
    "end": "out.addr() + count.next_multiple_of(3)",
    "instance": "0",
}
COMPACT = {"pairs.base": "pairs.as_ptr()", "fillers.base": "self.fillers.as_ptr()", "KEPT.base": "&raw const KEPT"}
ROOM = {"out.base": "self.outs[stream]", "out.end": "self.outs[stream].addr() + self.lens[stream]"}
SOURCE = Site(f"{FILE}:decode_streams", slice_("src", "src"))
SITES = [
    Site(f"{FILE}:decode_4", IN_STAGES | IN_FOUR, [SOURCE, Site(f"{FILE}:decode_some", STAGES)]),
    Site(f"{FILE}:decode_8", IN_STAGES, [SOURCE, Site(f"{FILE}:decode_split", STAGES)]),
    Site(f"{FILE}:compact", COMPACT | {"out.floor": "to", "instance": "0"}, [Site(f"{FILE}:accept", ROOM)], False),
]
# Positions are so far from wrapping around.
POSITION_MIN = -(1 << 62)


class Lanes:
    """Each writes `step` bytes per round, from the same offset on in a stage of its own."""

    def __init__(self, image, lanes, width, step):
        self.stage_len, self.loaded, self.step = image.values["STAGE_LEN"], image.values["LOADED"], step
        self.src, self.stages = Hostile("src"), Tapes("stages", lanes, self.stage_len)
        self.rows = Table("rows", 2 * width, None, 2 * width, lambda row, _: True)
        self.log, self.log_max = BitVec("log", 64), image.values["LOG_MAX"]
        self.out = self.stages.base + BitVec("start", 64)
        # Where the loop may stop, and where it does, unless that is where it starts.
        self.limit, self.end = BitVec("limit", 64), BitVec("end", 64)
        self.first = [BitVec(f"first[{it}]", 64) for it in range(lanes)]

    def enter(self, s, frame):
        s["rax"], s["rcx"], s["rdx"], s["rsi"] = 64 - self.log, self.out, frame.base, self.rows.base
        s.set_field(frame, "limit", self.limit)
        s.set_field(frame, "seven", BitVecVal(7, 64))
        first_stage, has_size = self.stages.parts[0], self.rows.size == self.rows.row_size << self.log
        return self.written(s, self.out) | {
            "the table has a size": And(self.log != 0, ULE(self.log, self.log_max), has_size),
            "the source has a size": ULT(self.src.size, 1 << 59),
            "floors": And([ULE(it.floor, self.out + i * self.stage_len) for i, it in enumerate(self.stages.parts)]),
            "room for a round": first_stage.holds(self.out, self.step),
            "room for all rounds": And(ULE(self.out, self.limit), ULE(self.end, first_stage.end)),
            "whole rounds": And(
                self.is_round(self.out), ULE(self.limit, self.end), ULT(self.end - self.limit, self.step)
            ),
        }

    def is_round(self, address):
        return URem(Extract(15, 0, self.end - address), self.step) == 0

    def written(self, s, address):
        return {"written": And([UGE(s[it], address + i * self.stage_len) for i, it in enumerate(self.stages.parts)])}

    def are_in_source(self, positions):
        return {"positions": And([And(it >= POSITION_MIN, it <= 8 * self.src.size) for it in positions])}

    def went_down(self, now, by_at_most, first=None):
        pairs = zip(now, first or self.first)
        return {"went down": And([And(a <= b, ULE(b - a, by_at_most)) for a, b in pairs])}

    def loop(self, lowest, first=None):
        def invariant(s):
            at = s["rcx"]
            is_within = And(ULE(self.out, at), self.stages.parts[0].holds(at, self.step), ULE(at, self.end))
            facts = {"within": is_within, "whole rounds": self.is_round(at)} | self.written(s, at)
            return facts | self.went_down(lowest(s), 64 * (at - self.out), first)

        return Cut("2", invariant, lambda s: -s["rcx"])

    def kernel(self, name, image, code, frame, enter, cuts, postcondition):
        """The caller has asked the processor."""
        code = replace(code, features=code.features | {"bmi", "bmi2"})
        regions, results = [self.src, self.stages, self.rows, frame], x64.GPRS[8:]
        return Kernel(name, x64, image, code, regions, [enter], cuts, postcondition, results, stack_size=128)


FRAME = {"limit": Field(0, 8), "seven": Field(8, 8), "wanted": Field(16, 8, 4)}


def decode_4(lanes, image, code):
    d, frame, registers = lanes(image, 4, 1, 3), Struct("frame", FRAME | {"src": Field(48, 8)}, 8), x64.GPRS[12:]
    lowest = lambda s: [s[it] for it in registers]

    def enter(s):
        s.set_field(frame, "src", d.src.base)
        for register, first in zip(registers, d.first):
            s[register] = first
        return d.enter(s, frame) | d.are_in_source(it + d.loaded for it in d.first)

    cuts = [d.loop(lowest), *(Cut(f"4{lane}") for lane in range(4))]
    postcondition = lambda s: d.written(s, d.end) | d.went_down(lowest(s), 64 * d.stage_len)
    return d.kernel("decode_4", image, code, frame, enter, cuts, postcondition)


def decode_8(lanes, image, code, width):
    d, frame, registers = lanes(image, 8, width, 5 * width), Struct("frame", FRAME, 8), x64.GPRS[8:]

    def enter(s):
        s["rdi"] = d.src.base
        for register, first in zip(registers, d.first):
            s[register] = first
        return d.enter(s, frame) | d.are_in_source(d.first)

    lowest = lambda s: [s.on_stack(8 * (7 - lane)) for lane in range(8)]
    cuts = [d.loop(lowest, [it - d.loaded for it in d.first]), *(Cut(f"4{it[1:]}") for it in registers)]
    postcondition = lambda s: d.written(s, d.end) | d.went_down([s[it] for it in registers], 64 * d.stage_len + 64)
    return replace(d.kernel(f"decode_8<{width}>", image, code, frame, enter, cuts, postcondition), instance=width)


def compact(isa, image, code, source=Hostile, tape=Tape):
    pairs, fillers, out = source("pairs", size=16), source("fillers", size=16, align=16), tape("out")
    contents = image.static("literals::KEPT")[1]
    fields = {"shuffles": Field(0, 16, 256), "weights": Field(4096, 16)}
    kept = Struct("KEPT", fields, image.values["Kept.align"], contents)
    first_input = code.operands.index(next(iter(code.inputs)))
    dropped, *inputs = code.operands[first_input - 1 : first_input + 4]

    def enter(s):
        for register, value in zip(inputs, [pairs.base, out.floor, fillers.base, kept.base]):
            s[register] = value
        return {"room": out.holds(out.floor, 16)}

    postcondition = lambda s: {"dropped": ULE(s[dropped], 8), "written": UGE(s[out], out.floor + 16)}
    name = f"compact/{isa.__name__[7:]}"
    return Kernel(name, isa, image, code, [pairs, fillers, out, kept], [enter], [], postcondition, [dropped])


def kernels(lanes=Lanes, compact=compact):
    image = rust_image("x64", [PROBE])
    yield from (decode_4(lanes, image, it) for it in image.asm_blocks(f"{FILE}:decode_4"))
    for width in (1, 2):
        yield from (decode_8(lanes, image, it, width) for it in image.asm_blocks(f"{FILE}:decode_8<{width}>"))
    yield from (compact(x64, image, it) for it in image.asm_blocks(f"{FILE}:compact"))
    image = rust_image("arm64", [PROBE])
    yield from (compact(arm64, image, it) for it in image.asm_blocks(f"{FILE}:compact"))
