"""`src/highway/unzstd/sequences/aarch64.rs`"""

from z3 import And, BitVecVal, Extract, Or, UGE, ULE

from prover import arm64
from prover.build import rust_image
from prover.engine import Cut

from .zstd_sequences import PROBES, Data, Overlap, sites


class Arm64(Data):
    ISA, FILE = arm64, "unzstd/sequences/aarch64.rs"
    FRAME = dict.fromkeys(
        "literals_end out_end loaded_min out detached_len detached_end orders constants".split(), (8,)
    )
    FRAME |= dict.fromkeys("span is_far reach.detached_len reach.gap".split(), (4,))
    CONSTANTS = {"widen": (4, 8), "bytes_of_lane": (4, 4), "index_shifts": (2, 8)}
    CONSTANTS |= {"periods.shuffles": (32, 16), "periods.strides": (1, 16)}
    GROUP, POINTED_AT, FRAME_FOR_PREPARE = "x20", "sums", "x25"
    SPARE, WORD, LOADED, ROWS, STATES = "x0", "x1", "x2", ["x3", "x4", "x5"], ["x6", "x7", "x8"]
    LITERALS, OUT, SURPLUS, REACH, REACHES, REPEATS = "x16", "x17", "x24", "w12", "v10", "v23"
    FROM, TO, MATCH_END, STRIDE, PATTERN = "x14", "x12", "x15", "x13", ["v8", "v9"]
    STACK_FOR_PREPARE = STACK_FOR_OVERLAP = 0

    def prepare_cuts(self):
        def numbers(s):
            """A new offset that is negative is not picked."""
            lanes = zip(s.lanes("v22") + s.lanes("v24"), s.lanes("v18") + s.lanes("v19"), s.lanes("v2", 2))
            is_choice = lambda new, len_, code: And(
                ULE(code, 4), Or(new >= 0, code & 3 != 0), Or(code != 4, new | len_ == 0)
            )
            lengths = self.are_lengths(s.lanes("v18") + s.lanes("v19"), s.lanes("v20") + s.lanes("v21"))
            return lengths | {"new": And([is_choice(*it) for it in lanes])}

        def resolvable(s, orders=("x13", "x14")):
            codes = [Extract(at + 1, at, s[it]) for it in orders for at in (0, 2, 4, 6)]
            return {"new": And([Or(a >= 0, code != 0) for a, code in zip(s.lanes("v22") + s.lanes("v24"), codes)])}

        both = lambda s, first: s.lanes(f"v{first}") + s.lanes(f"v{first + 1}")
        offsets = lambda s: {"offsets": self.can_be_repeated(both(s, 26) + s.lanes("v15"))}
        ends = lambda s: self.add_up(both(s, 16), both(s, 18), both(s, 20))
        return [
            Cut("umaxv h3, v2.8h", numbers, forget=("v2", "v18", "v19", "v20", "v21", "v22", "v24")),
            Cut("24", lambda s: resolvable(s) | {"few rounds": UGE(s["w12"], -self.group)}, lambda s: -s["w12"]),
            Cut("25", resolvable),
            Cut("stp q26, q27, [x21, #0xe0]", offsets, forget=("v26", "v27", "v15")),
            Cut("stp q16, q17, [x21, #0x80]", ends, forget=("v16", "v17")),
        ]

    def enter_overlap(self, s):
        s["x6"] = s["x7"] = s["x8"] = BitVecVal(0, 64)
        s["x22"], s["x23"], s["x25"] = BitVecVal(-1, 64), BitVecVal(-8, 64), self.frame.base
        return {"span": Or(self.span == self.chunk, self.span == 2 * self.chunk)}

    def between_groups(self, s):
        return {"the other group": s["x21"] == self.pointer_to(1 - self.running(s))}

    def surplus_so_far(self, s):
        return s["x24"]

    def overlap_cuts(self, overlap):
        def long_literals(s):
            from_, to = overlap.ends_of(s, overlap.special(s))
            return {
                "in step": s["x14"] == from_ + (s["x15"] - to),
                "within": And(ULE(to, s["x15"]), ULE(s["x15"], s["x12"])),
                "written": UGE(s[self.out], s["x15"] + self.chunk),
            }

        return [Cut("62", long_literals, lambda s: s["x12"] - s["x15"]), Cut("21")]


SITES = sites(Arm64.FILE)


def kernels(data=Arm64):
    image = rust_image("arm64", PROBES + [Arm64.probe()])
    for running in (0, 1):
        yield from (data.prepare(image, it, running) for it in image.asm_blocks(f"{Arm64.FILE}:prepare"))
    overlap = Overlap(data(image, lambda group, name: True))
    yield from (overlap.kernel("overlap", image, it) for it in image.asm_blocks(f"{Arm64.FILE}:overlap"))
