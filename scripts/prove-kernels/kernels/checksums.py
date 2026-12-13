"""What is `unsafe` in `src/highway/checksums.rs`, and all targets of `src/jsc/bindings/highway_checksums.cpp`."""

import re
from functools import cache, partial

from z3 import And, BitVec, BoolVal, UGE, ULE, ULT

from prover.engine import Stuck
from prover.ir.engine import Cut, Loop, Loops, Note
from prover.ir.memory import ForAll, Partial, Region
from prover.values import Value

from . import highway
from .highway import bytes_

COPY = "(a: u32, b: &[u8], c: &mut [core::mem::MaybeUninit<u8>]) -> usize"
COPY += " {{ let mut it = std::io::BorrowedBuf::from(c); {}(a, b, it.unfilled()); it.len() }}"
FUNCTIONS = {it: f"(a: u32, b: &[u8]) -> u32 {{ {it}(a, b) }}" for it in ("crc32", "adler32")}
FUNCTIONS |= {it: COPY.format(it) for it in ("copy_and_crc32", "copy_and_adler32")}
TARGETS = "SSSE3 SSE4 AVX2 AVX3 AVX3_DL NEON_WITHOUT_AES NEON NEON_BF16".split()
# They only compute, and it does not matter what.
OPAQUE = r"llvm\.[\w.]*(clmul|pmull|crc32|dpbusd|udot|pmaddubs|vpermi2var)[a-z\d.]*?(?=(\.v\d+i\d+)*$)"


@cache
def modules(arch):
    return highway.modules(f"{arch}-checks-on", "checksums", FUNCTIONS)


def anything(s, it, arguments):
    return Value.of(s.fresh("result", 8 * it.type.size), Value.join(arguments).poison)


def least(arch, name):
    """How many bytes the kernels need."""
    return 16 if "adler" in name.lower() else 4 * (arch == "x64")


def wrapper(arch, name):
    input_, out = bytes_("input"), Region("out", Partial(0, BitVec("room", 64), 0)).parts[0]

    def kernel(s, it, arguments):
        """As `target()` proves."""
        _, from_, *to, len_ = arguments
        s.require("there are enough bytes", UGE(len_.term, least(arch, name)))
        s.require("they are input", s.span(from_, len_.term, False) is input_)
        for address in to:
            s.span(address, len_.term, True).fill(s, s.pointer(address.term).offset, len_.term, lambda _: BoolVal(True))
        return anything(s, it, arguments)

    def leave(*_):
        """It goes on as a safe caller."""
        raise Stuck

    safe = {"crc32_without_kernel": anything, "long_adler32": leave, "in_pieces": leave}
    contracts = {a: c for a in modules(arch)[0].bodies for b, c in safe.items() if f"{len(b)}{b}" in a}
    copies = name.startswith("copy")
    enter = lambda s: s.call(BitVec("sum", 32), input_, input_.stop, *[out, out.stop] * copies) or {}
    filled = lambda s: {"len": ULE(s.result.term, out.stop), "filled": ForAll(out, lambda at: at < s.result.term)}
    options = dict(contracts=contracts | {f"highway_{name}": kernel}, may_panic=copies, opaque=["TABLES"])
    return highway.kernel(modules(arch), name, [input_, out], enter, [], filled if copies else lambda s: {}, **options)


def target(arch, target, name):
    input_, copies, module = bytes_("input"), name.startswith("Copy"), modules(arch)[1]
    out = Region("out", Partial(0, input_.stop, 0)).parts[0]

    def at(s):
        """Of `input`, which may be a reference."""
        words = s.lanes("input", 8)
        words = words if len(words) == 2 else s.words("input", 2)
        return s.offset(words[0], input_), s.offset(words[1], out)

    def len_(s):
        return s.words("len", 1)[0] if s.pointer(s["len"]).region else s["len"]

    def invariant(s, left, step=1, ahead=0, end=None):
        """So many bytes are left, in steps, of which some have been copied."""
        (start, copy), end = at(s), s["end"] if end is None else end
        facts = {"left": And(start == end - left, ULE(left, end), left & step - 1 == 0, ULE(ahead, left))}
        return facts | ({"copy": copy == start, "copied": ForAll(out, lambda it: it < start + ahead)} if copies else {})

    constant = lambda s, name: s[name].as_long()
    strides = lambda s: invariant(s, len_(s), constant(s, "N"), constant(s, "kStride"))

    def vectors(s):
        size = constant(s, "N")
        return {"at": And(s["at"] & size - 1 == 0, ULT(s["at"], s["len"]), ULE(s["len"], 512))} | invariant(
            s, s["len"], size, s["at"]
        )

    def parts(s):
        start, done = at(s)[0], s["i"]
        is_copied = lambda it: And(it < start + 2048, ULT(it - start & 511, done)) | (it < start)
        return {"i": And(done & 7 == 0, ULE(done, 512))} | ({"copied": ForAll(out, is_copied)} if copies else {})

    def words(s):
        start, copy = at(s)
        facts = {"words": And(ULE(s["words"], s["len"] >> 3), start == s["from"] + (s["len"] & -8) - 8 * s["words"])}
        return facts | ({"copy": copy == start, "copied": ForAll(out, lambda it: it < start)} if copies else {})

    ends = lambda s: {"end": at(s)[0] + len_(s)}
    is_folded = target not in ("SSSE3", "NEON_WITHOUT_AES")
    if "Adler" in name:
        cuts = [
            Note("size_t left = len % kGroup;", note=ends),
            Loop(
                "left -= N)",
                lambda s: invariant(s, s["len"] + s["left"], constant(s, "N")) | {"few": ULT(s["left"], 256)},
                lambda s: s["left"],
            ),
            Loop("len -= kGroup)", lambda s: invariant(s, s["len"], constant(s, "kGroup")), len_),
        ]
    else:
        cuts = is_folded * [
            Note("auto sum = hn::Zero(d), next =", note=ends),
            Cut(
                "next = hn::Xor(next, input.Load(d, 0));",
                lambda s: invariant(s, s["len"], constant(s, "N")) | {"some": s["len"] != 0},
            ),
            Loops("for (; len >= ", strides, len_, within="FoldStrides"),
            Loop("at != len - N; at += N)", vectors, lambda s: ~s["at"]),
        ]
        cuts += (arch == "arm64") * [
            Cut("return Crc32ByInstruction(", lambda s: invariant(s, s["len"], end=input_.stop)),
            Note("for (size_t words = len / 8;", note=lambda s: {"from": at(s)[0]}),
            Loop("words != 0; words--", words, lambda s: s["words"]),
        ]
        cuts += (target == "NEON_WITHOUT_AES") * [
            Note("for (; len >= 4 * part;", note=ends),
            Loop("len -= 4 * part,", lambda s: invariant(s, s["len"]), len_),
            Loop("i < part; i += 8)", parts, lambda s: ~s["i"]),
        ]

    def enter(s):
        s.call(BitVec("sum", 32), input_, *[out] * copies, input_.stop)
        return {"len": UGE(input_.stop, least(arch, name))}

    [symbol] = [it for it in module.bodies if it.startswith(f"_ZN3bun{len(target) + 2}N_{target}L{len(name)}{name}E")]
    contracts = {it[0]: anything for it in map(partial(re.match, OPAQUE), module.declared) if it}
    if "Vpclmulqdq" in name:
        narrow = (it for it in module.bodies if "N_AVX2L11FoldStridesILm6E" in it)
        contracts |= dict.fromkeys(narrow, lambda s, *_: s.fail("long input goes the wide way"))
    copied = lambda s: {"copied": ForAll(out, lambda at: And(copies, at < out.stop))}
    options = dict(contracts=contracts, opaque=["kFactors", "kShifts", "kGathers"], covers_lines=True)
    options["dead"] = ["padded"] * (target == "NEON")
    return highway.kernel(modules(arch), symbol, [input_, out], enter, cuts, copied, **options)


def functions():
    yield from ((f"{name}/{arch}", partial(wrapper, arch, name)) for arch in ("x64", "arm64") for name in FUNCTIONS)
    for it in TARGETS:
        for name in ["Crc32", "Adler32"] + ["Crc32Vpclmulqdq"] * (it == "AVX2"):
            for name in (name, f"CopyAnd{name}"):
                yield f"{name}/{it}", partial(target, "arm64" if "NEON" in it else "x64", it, name)
