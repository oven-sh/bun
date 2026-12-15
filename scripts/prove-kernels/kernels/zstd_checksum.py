"""`src/highway/unzstd/checksum.rs`"""

from z3 import And, BitVec, UGE, ULT

from prover import x64
from prover.build import Probe, Site, rust_image
from prover.engine import Cut, Kernel
from prover.memory import Field, Hostile, Struct

from .zstd_sequences import slice_

FILE = "unzstd/checksum.rs"


PRODUCTS = {"products.base": "(&raw const products).addr().next_multiple_of(32)"}
SITES = [Site(f"{FILE}:with_avx2", slice_("fours", "fours") | PRODUCTS | {"instance": "0"})]


def with_avx2(image, code, source=Hostile):
    src, products = source("fours"), Struct("products", {"words": Field(0, 8, 16, True)}, 32, is_initialized=False)
    skipped = BitVec("skipped", 64)

    def enter(s):
        s["rax"], s["rsi"], s["rdi"] = src.end, src.base, products.base - skipped
        return {"aligned": ULT(skipped, 32), "two or more": UGE(src.size, 256), "fours": src.size & 127 == 0}

    cuts = [
        Cut("vmovq xmm4, rdx", lambda s: {"aligned": s["rdi"] == products.base}, forget=("rdi",)),
        Cut(
            "2",
            lambda s: {"fours": And(src.holds(s["rsi"], 128), (src.end - s["rsi"]) & 127 == 0)},
            lambda s: -s["rsi"],
        ),
    ]
    return Kernel("with_avx2", x64, image, code, [src, products], [enter], cuts, lambda s: {}, x64.GPRS[8:12])


def kernels(with_avx2=with_avx2):
    image = rust_image("x64", [Probe(FILE, {})])
    yield from (with_avx2(image, it) for it in image.asm_blocks(f"{FILE}:with_avx2"))
