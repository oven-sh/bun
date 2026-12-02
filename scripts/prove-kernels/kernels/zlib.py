"""`src/highway/zlib.rs` with `src/jsc/bindings/highway_zlib.cpp`."""

from functools import cache, partial

from z3 import And, BitVec, BitVecs, Concat, Extract, ULE, ULT, ZeroExt

from prover.ir.engine import Cut, Loop
from prover.ir.memory import ForAll, Partial, Region, Struct
from prover.ir.semantics import undefined

from . import highway
from .highway import is_defined, noise

MATCH_SPAN = 320
FUNCTIONS = {
    "copy_match": "(a: &Span, b: &Span, c: usize, d: usize, e: Option<usize>) { copy_match(a, b, c, d, e) }",
    "new": "(a: &mut Vec<u8>, b: usize, c: usize) -> Appender<'_> { Appender::new(a, b, c) }",
    "position": "(a: &mut Appender) -> usize { a.position() }",
    "push": "(a: &mut Appender, b: [u8; 4], c: usize) { a.push(b, c) }",
    "copy": "(a: &mut Appender, b: usize, c: usize) -> bool { a.copy(b, c) }",
    "drop": "(a: Appender) { drop(a) }",
}


@cache
def modules(arch):
    return highway.modules(arch, "zlib", FUNCTIONS)


def copying(out, source=None):
    def spans(s):
        return {a: b.region.holds(s.offset(a, b), MATCH_SPAN) for a, b in [("from", source or out), ("to", out)]}

    def chunks(s):
        done, left, *_ = s.lanes("iter", 8)
        is_copied = lambda at, len_=s["len"]: And(at < done, ULT(at, len_))
        return {"done": done == 320 - 32 * left, "left": ULE(left, 9), "written": ForAll(out, is_copied)}

    def repeats(s):
        to = s.offset("to", out)
        return {"to": ULT(to, s["len"]), "written": ForAll(out, lambda at: at < to)}

    return [
        Cut("if distance < len.min(CHUNK) {", spans),
        Loop("for at in (CHUNK..MAX_LEN)", chunks, lambda s: s.lanes("iter", 8)[1]),
        Loop("hn::StoreU(first, d, to);", repeats, lambda s: ~s.offset("to", out)),
    ]


def copy_match(arch):
    from_, to = (noise(it, MATCH_SPAN, 1, True) for it in ("from", "to"))
    offset = ZeroExt(63, BitVec("is_some", 1)), BitVec("offset", 64)
    enter = lambda s: s.call(from_, to, *BitVecs("distance len", 64), *offset) or {}
    return highway.kernel(
        modules(arch), "copy_match", [from_, to], enter, copying(to, from_), lambda s: {}, dead=["= initializer"]
    )


def method(name, bits, arch):
    """Offsets count from the end of what is initialized. Only the history is copied."""
    before, history, room, spare = BitVecs("before history room spare", 64)
    out = Region("out", Partial(-before, spare, 0, ours=-history)).parts[0]
    vec = Struct("vec", (24, 8, {"capacity": (0, 8), "start": (8, 8), "len": (16, 8)}), is_writable=name == "drop")
    appender = Struct("appender", modules(arch)[0].layout("zlib::Appender"), is_writable=True)

    def invariant(s):
        slices = [s.field(appender, it) for it in ("all", "rest")]
        (start, len_), (at, left) = ((s.offset(Extract(63, 0, it), out), Extract(127, 64, it)) for it in slices)
        return {
            "vec": And(s.offset(s.field(appender, "vec"), vec) == 0, ULE(s.field(vec, "len"), before + at)),
            "all": And(-before <= start, start <= at, at <= spare, start + len_ == at + left),
            "rest": And(ULE(left, spare - at), s.field(appender, "full_len") == before + at + left),
            "initialized": ForAll(out, lambda it: it < at),
            "defined": is_defined(s, appender),
        }

    def enter(s):
        s.set_field(vec, "start", out.region.anchor - before)
        s.set_field(vec, "capacity", before + spare)
        s.call(appender, *[vec] * (name == "new"), *(BitVec(f"argument{a}", b) for a, b in enumerate(bits)))
        if name == "new":
            return {"len": s.field(vec, "len") == before}
        s.set_field(appender, "vec", vec.region.anchor)
        s.set_field(appender, "all", Concat(history + room, out.region.anchor - history))
        s.set_field(appender, "rest", Concat(room, out.region.anchor))
        return invariant(s)

    if name == "new":
        appender.initial = undefined(appender.stop).bytes
    postcondition = (lambda s: {"len": s.field(vec, "len") == before}) if name == "drop" else invariant
    cuts = copying(out) * (name == "copy")
    return highway.kernel(modules(arch), name, [appender, vec, out], enter, cuts, postcondition)


def functions():
    methods = {"new": [64, 64], "position": [], "push": [32, 64], "copy": [64, 64], "drop": []}
    for arch in ("x64-checks-on", "arm64-checks-on"):
        yield f"copy_match/{arch}", partial(copy_match, arch)
        yield from ((f"{name}/{arch}", partial(method, name, bits, arch)) for name, bits in methods.items())
