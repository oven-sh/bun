"""`src/highway/unzstd/sequences/x86_64.rs`"""

from dataclasses import replace
from itertools import product

from z3 import And, BitVec, BitVecVal, Bool, Extract, If, LShR, Or, UGE, ULE, ULT

from prover import x64
from prover.build import Site, rust_image
from prover.engine import Cut, Kernel

from .zstd_sequences import PROBES, Data, Overlap, sites


class X64(Data):
    ISA, FILE = x64, "unzstd/sequences/x86_64.rs"
    FRAME = dict.fromkeys("last_detached last_detached_span gap".split(), (4, 8))
    FRAME |= dict.fromkeys("orders literals_end out_end loaded_min span out detached_len detached_end".split(), (8,))
    FRAME |= {"rest_of_gap": (8,)}
    CONSTANTS = {"numbers": (4, 56), "spread": (2, 16), "periods.shuffles": (32, 16), "periods.strides": (1, 16)}
    CONSTANTS |= {"source_max": (8, 4)}
    GROUP, POINTED_AT, FRAME_FOR_PREPARE = "r14", "ends", "rdx"
    SPARE, WORD, LOADED, ROWS, STATES = "rax", "rdx", "r15", ["r8", "r9", "r10"], ["r11", "r12", "r13"]
    LITERALS, OUT, SURPLUS, REACH, REACHES, REPEATS = "rsi", "rdi", "r11", "ecx", "ymm14", "ymm15"
    FROM, TO, MATCH_END, STRIDE, PATTERN = "rdx", "r8", "rax", "rbx", ["ymm0"]
    STACK_FOR_PREPARE, STACK_FOR_OVERLAP = 32, 384
    rest_of_gap, is_distant = BitVec("rest_of_gap", 64), False

    @classmethod
    def probe(cls):
        probe = super().probe()
        return replace(probe, values=probe.values | {"SHORTENED_GAP": "SHORTENED_GAP"})

    def source_at(self, start, source):
        return super().source_at(start, source) + If(source > self.constants["SOURCE_MAX"], self.rest_of_gap, 0)

    def is_gap(self):
        gap = self.constants["SHORTENED_GAP"]
        is_shortened = And(self.gap == gap, self.rest_of_gap == self.detached.end - self.out.base - gap)
        return If(self.rest_of_gap == 0, super().is_gap(), is_shortened)

    def chosen_rest_of_gap(self):
        gap, limit = self.detached.end - self.out.base, self.constants["REACH_MAX"] // 2
        is_supported = And([Bool(f"has {it}") for it in ("avx2", "bmi", "bmi2")])
        is_distant = And(self.detached.size != 0, Or(gap >= limit, gap <= -limit), is_supported)
        return If(is_distant, gap - self.constants["SHORTENED_GAP"], 0)

    def prepare_cuts(self):
        def resolvable(s, are_due=[False] * 8):
            """A new offset that is negative is not picked."""
            codes = [Extract(at + 1, at, s["rcx"]) for at in (0, 2, 4, 6, 16, 18, 20, 22)]
            lanes = zip(s.lanes("ymm6"), codes, are_due)
            return {"an order": s["rcx"] & 0xFF00FF00 == 0, "new": And([Or(a >= 0, b != 0, c) for a, b, c in lanes])}

        lengths = lambda s: self.are_lengths(s.lanes("ymm3"), s.lanes("ymm5"))
        offsets = lambda s: {"offsets": self.can_be_repeated(s.lanes("ymm1") + s.lanes("ymm9"))}
        ends = lambda s: self.add_up(s.lanes("ymm2"), s.lanes("ymm3"), s.lanes("ymm5"))
        return [
            Cut("vpsllvd ymm2, ymm10, ymm2", lengths, forget=("ymm3", "ymm5", "ymm6")),
            Cut("24", lambda s: resolvable(s, [it == -1 for it in s.lanes("ymm0")]), lambda s: s["ebx"]),
            Cut("25", resolvable, forget=("ymm6",)),
            Cut("vpslld ymm2, ymm2, 0x10", offsets, forget=("ymm1", "ymm9")),
            Cut("vmovdqa ymmword ptr [rcx], ymm2", ends, forget=("ymm2",)),
        ]

    def enter_overlap(self, s):
        s["r12"], s["r13"] = self.frame.base, BitVecVal(0, 64)
        return {} if self.is_distant else {"the gap is whole": self.rest_of_gap == 0}

    def between_groups(self, s):
        return {}

    def surplus_so_far(self, s):
        return s.on_stack(160)

    def overlap_cuts(self, overlap):
        def long_literals(s):
            from_, to = overlap.ends_of(s, overlap.special(s))
            return {
                "in step": s["rdx"] == s["rax"] - self.chunk - (to - s["rdi"]) + (from_ - s["rsi"]),
                "within": And(ULE(to - s["rdi"] + self.chunk, s["rax"]), ULT(s["rax"], s["r8"])),
                "written": UGE(s[self.out], s["rdi"] + s["rax"]),
            }

        return [
            Cut("63.0", long_literals, lambda s: s["r8"] - s["rax"]),
            Cut("62", lambda s: {"written": UGE(s[self.out], s["rdi"] + s["r8"])}),
        ]


def find(data, image, code, running):
    d = data(image, lambda group, name: group == running and name in ("sums", "bits"))
    found, end = BitVec("found", 64), BitVec("end", 64)
    slots = BitVecVal(int.from_bytes(bytes(d.slots), "little"), 64)

    def progress(s):
        return d.are_found(s, running, end - s["rdi"]) | {
            "left": ULE(s["rdi"], end - found),
            "loaded": If(found == end, s["r15"] == d.src.base + BitVec("loaded", 64), d.can_load(s["r15"])),
        }

    def enter(s):
        s["rcx"], s["rsi"], s["rdi"] = d.src.base + 7, LShR(slots, 8 * found & 63), end - found
        s["r11"] = s["r12"] = s["r13"] = BitVecVal(0, 64)
        s["r14"] = d.pointer_to(running)
        return d.enter_tables(s) | progress(s) | {"counts": And(ULE(found, end), ULE(end, d.group))}

    def invariant(s):
        has_slots = s["rsi"] == LShR(slots, 8 * (end - s["rdi"]))
        return progress(s) | d.next_rows(s) | {"slots": Or(s["rdi"] == 0, has_slots)}

    cuts = [Cut("22", invariant, variant=lambda s: s["rdi"])]
    regions = [d.sequences, d.src, *d.tables.values()]
    results = "rax rdx rdi r8 r9 r10 r15".split()
    postcondition = lambda s: progress(s) | d.settled_rows(s)
    return d.finished(
        Kernel(f"find/{running}", x64, image, code, regions, [enter], cuts, postcondition, results, {}, 16)
    )


SITES = sites(X64.FILE, "4 * IS_WIDE as u8 + 2 * IS_FAR as u8 + IS_DISTANT as u8")
SITES.append(Site(f"{X64.FILE}:find", {"found": "sequences.found", "end": "end", "instance": "0"}, SITES[0].callers))


def kernels(data=X64):
    image = rust_image("x64", PROBES + [X64.probe()])
    for running in (0, 1):
        yield from (find(data, image, it, running) for it in image.asm_blocks(f"{X64.FILE}:find"))
        yield from (data.prepare(image, it, running) for it in image.asm_blocks(f"{X64.FILE}:prepare"))
    for instance, (is_wide, is_far, is_distant) in enumerate(product((False, True), repeat=3)):
        name = f"overlap<{is_wide}, {is_far}, {is_distant}>".lower()
        d = data(image, lambda group, name: True, image.values["CHUNK"] << is_wide)
        d.is_distant = is_distant
        for code in image.asm_blocks(f"{X64.FILE}:{name}"):
            yield replace(Overlap(d).kernel(name, image, code), instance=instance)
