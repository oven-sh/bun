"""The Rust in `src/highway/unzstd`: what all its parts need."""

from functools import cache, partial

from z3 import And, BitVec, BitVecVal, If, Or, ULE, ULT

from prover.ir.build import rust_module
from prover.ir.engine import Loops
from prover.ir.memory import Region
from prover.ir.modular import Place, Record, Shape, Spec, World
from prover.memory import Hostile, Tape
from prover.values import Value

from . import zstd_checksum, zstd_literals, zstd_sequences_arm64, zstd_sequences_x64

FILES = "mod checksum literals sequences/mod sequences/tables sequences/x86_64 sequences/aarch64".split()
ITEMS = {
    "unzstd/mod.rs": """
#[unsafe(no_mangle)] pub fn slice_as_tape(bytes: &mut [u8]) -> Tape<'_> { Tape::slice(bytes) }
#[unsafe(no_mangle)] pub fn vec_as_tape(vec: &mut Vec<u8>, start: usize) -> Tape<'_> { Tape::vec(vec, start) }
""",
    "unzstd/sequences/tables.rs": "#[unsafe(no_mangle)] pub fn offset_codes() -> Codes { Codes::OFFSETS }",
    zstd_literals.FILE: zstd_literals.PROBE.items,
}


@cache
def module(arch):
    sites = [it for m in (zstd_checksum, zstd_literals, zstd_sequences_arm64, zstd_sequences_x64) for it in m.SITES]
    return rust_module(arch, ITEMS, sites=sites, not_inlined=[f"unzstd/{it}.rs" for it in FILES])


class ZstdWorld(World):
    def __init__(self, arch):
        super().__init__(module(arch))
        self.arch = arch

    def shape(self, name, cells={}, nested={}, **options):
        """With the sizes of the cells of arrays, and shapes in place of fields."""
        size, align, found = self.module.layout(name)
        fields = {a: (at, cells[a], b // cells[a]) if a in cells else (at, b) for a, (at, b) in found.items() if b}
        for field, shape in nested.items():
            start = fields.pop(field)[0]
            fields |= {a: (start + at, *rest) for a, (at, *rest) in shape.fields.items()}
            options = {it: getattr(shape, it) | options.get(it, {}) for it in ("points", "fixed")} | {
                it: value for it, value in options.items() if it == "anchor"
            }
        return Shape(size, align, fields, **options)

    def vec(self):
        inner = self.shape("raw_vec::RawVecInner<alloc::alloc::Global>")
        raw = self.shape("raw_vec::RawVec<u8, alloc::alloc::Global>", nested={"inner": inner})
        return self.shape("vec::Vec<u8, alloc::alloc::Global>", nested={"buf": raw})

    def add_vec(self):
        """That a tape may be about."""
        shape, self.vec_fields = self.vec(), {it: BitVec(f"vec.{it}", 64) for it in ("ptr", "len", "cap")}
        initial = Value.join(Value.of(self.vec_fields[it]) for it in sorted(shape.fields, key=shape.fields.get))
        self.vec_part = self.add(Region("vec", Record(0, shape, initial, True), align=shape.align))

    def tapes_for(self, out):
        """By what they are made from."""
        for name, vec in {"slice": BitVecVal(0, 64), "vec": self.vec_part}.items():
            yield name, self.shape("unzstd::Tape", fixed={"start": out.base, "capacity": out.size, "vec": vec})

    def vec_is_sound(self, s, frontier):
        """It is only longer than at first, by what is initialized."""
        shape, old = self.vec(), self.vec_fields
        new = {it: Value(s.content(self.vec_part)[at : at + size]).term for it, (at, size) in shape.fields.items()}
        is_longer = And(
            ULE(old["len"], new["len"]), ULE(new["len"], old["cap"]), ULE(old["ptr"] + new["len"], frontier)
        )
        return And(new["ptr"] == old["ptr"], new["cap"] == old["cap"], Or(new["len"] == old["len"], is_longer))

    def specify_allocation(self, name, function, shape, address, is_sound):
        """Whether there is memory or not."""

        def allocate(s, call, values, result):
            s.require("the layout is right", And(values[0].term == shape.size, values[1].term == shape.align))
            return Value.of(result)

        for how, result in {"granted": address, "refused": BitVecVal(0, 64)}.items():
            external = lambda suffix: next(it for it in self.module.declared if it.endswith(suffix))
            contracts = {external("___rust_alloc"): partial(allocate, result=result), external("_v2"): lambda *_: None}
            is_done = lambda c, it=result: {"result": c.result.term == it} | (
                is_sound(c.state) if it is address else {}
            )
            self.specify(
                Spec(
                    f"{name}/{how}", function, {}, postcondition=is_done, options={"contracts": contracts, "dead": [""]}
                )
            )


def fold(invariant=lambda s: {}):
    """Over a slice."""
    return Loops("acc = f(acc", lambda s: {"index": ULT(s["i"], s["len"])} | invariant(s), lambda s: ~s["i"])


def is_tape(tape, frontier, vec, position=-1):
    """What it has from `position` on may be none of our business."""
    start, initialized, capacity = tape["start"], tape["initialized"], tape["capacity"]
    is_end_of_vec = And(
        ULE(vec["ptr"], start),
        ULE(vec["len"], vec["cap"]),
        vec["cap"] >= 0,
        vec["ptr"] + vec["len"] == start + initialized,
        vec["ptr"] + vec["cap"] == start + capacity,
    )
    return {
        "initialized": And(
            ULE(initialized, capacity), ULE(start + If(ULT(position, initialized), position, initialized), frontier)
        ),
        "vec": Or(tape["vec"] == 0, is_end_of_vec),
    }


def specify_load(w, src):
    """Of a word."""
    is_within = lambda start, end: {"within": And(ULE(src.base, start), ULE(start, end), ULE(end, src.end))}
    loop = Loops("self.next_back()", lambda s: is_within(*s.words("self", 2)), lambda s: s.words("self", 2)[1])
    function = w.function("unzstd/mod.rs", "load")
    w.specify(Spec("load", function, {"src.0": src.base, "src.1": src.size}, cuts=lambda c: [loop]))


def common(arch):
    w, out, src = ZstdWorld(arch), Tape("out"), Hostile("src")
    w.add(Place(out)), w.add(Place(src))
    tape, vec = w.shape("unzstd::Tape"), w.vec()
    vec.fixed = {"ptr": out.base, "cap": out.size}
    is_borrowed = lambda it: And(it.is_set(*tape.fields), out.holds(it["start"], it["capacity"]))
    w.specify(
        Spec(
            "Tape::slice",
            w.function("unzstd/mod.rs", "slice_as_tape"),
            {"_0": tape, "bytes.0": out.base, "bytes.1": out.size},
            lambda c: {"initialized": c.old["out"] == out.end},
            lambda c: is_tape(c.new["_0"], c.new["out"], dict.fromkeys(vec.fields, BitVecVal(-1, 64)))
            | {"borrowed": is_borrowed(c.new["_0"])},
        )
    )
    w.specify(
        Spec(
            "Tape::vec",
            w.function("unzstd/mod.rs", "vec_as_tape"),
            {"_0": tape, "vec": vec},
            lambda c: {
                "initialized": And(ULE(c.old["vec"]["len"], out.size), c.old["out"] == out.base + c.old["vec"]["len"])
            },
            lambda c: is_tape(c.new["_0"], c.new["out"], c.new["vec"])
            | {"borrowed": And(is_borrowed(c.new["_0"]), c.new["_0"]["vec"] == c["vec"])},
        )
    )
    specify_load(w, src)
    return w


def for_all_processors(world):
    for arch in ("x64", "arm64"):
        yield from ((f"{arch}:{name}", kernel) for name, kernel in world(arch).functions())


def functions():
    return for_all_processors(common)
