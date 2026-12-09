"""`src/highway/zstd_ladder.rs` with `src/jsc/bindings/highway_zstd_ladder.cpp`."""

import re
from functools import cache, partial
from itertools import product, takewhile
from random import Random
from struct import pack

from z3 import And, Not, ULT

from prover.ir.memory import Written
from prover.ir.staged import resized
from prover.values import Value, any_of, formula

from .. import highway
from . import linked, optimal, tables, wrappers
from .world import BITS, World, wide

STEPS = tables.STEPS | linked.STEPS | optimal.STEPS
FUNCTIONS = {
    "search": "(a: &mut Ladder, b: &Search<'_>, c: &mut Work, d: &mut Counts, e: &mut [u32; 3], f: &mut Vec<[u32; 3]>)"
    " -> usize { a.search(b, c, d, e, f) }",
    "fill": "(a: &mut Ladder, b: &[u8], c: Range<usize>, d: u32, e: &mut Work) { a.fill(b, c, d, e) }",
    "default": "(a: &mut MaybeUninit<Ladder>, b: &mut MaybeUninit<Work>)"
    " { a.write(Ladder::default()); b.write(Work::default()); }",
    "reset": "(a: &mut Ladder, b: &[(u8, u8)], c: u32, d: u32, e: u32) { a.reset(b, c, d, e) }",
    "copy_from": "(a: &mut Ladder, b: &Ladder) -> bool { a.copy_from(b).is_ok() }",
    "make_room": "(a: &mut Ladder, b: &u32) -> bool { a.make_room(|_| *b).is_ok() }",
    "make_work": "(a: &mut Work) -> bool { a.make_room().is_ok() }",
}
REPLAY = """
#[repr(C)]
struct Replay([CacheLine; 5292], [[MaybeUninit<u32>; 512]; 2], Counts, [[u32; 3]; 300], Parser, [u8; 4], [u8; 200], [u8; 900]);

#[unsafe(no_mangle)]
unsafe extern "C" fn prove_replay(Replay(scratch, [a, b], counts, found, parser, [c, d, e, f], older, bytes): &mut Replay) {
    use core::mem::ManuallyDrop as Kept;
    unsafe fn vec<T>(it: &mut [T]) -> Vec<T> {
        Vec::from_raw_parts(it.as_mut_ptr(), 0, it.len())
    }
    let ladder = |it| {
        let mut ladder = Kept::new(Ladder { entries: vec(it), layout: Layout::default() });
        ladder.reset(&[(*c, 0), (*d, *e), (20, 2), (3, 0)], 20, 8, 1000);
        let _ = ladder.make_room(|_| 7);
        ladder
    };
    let (mut own, mut other, mut work) = (ladder(a), ladder(b), Kept::new(Work(vec(scratch))));
    let older = &older[..usize::from(*f)];
    other.fill(older, 0..200, 800, &mut work);
    let prefix = &bytes[..if *parser as u32 >= 4 { 500 } else { 900 }];
    let search = Search {
        prefix, start: 5, index: 1000, older, attached: Some((&other, 1000)), hints: &[[90, 120, 40]], max_distance: 5000,
        nice_len: 60, caution: 8, patience: 150, parser: *parser,
    };
    own.search(&search, &mut work, counts, &mut [1, 4, 8], &mut Kept::new(vec(found)));
}
"""


@cache
def modules(arch):
    return highway.modules(f"{arch}-checks-on", "zstd_ladder", FUNCTIONS, REPLAY)


def fill(s, it, arguments):
    """`std::fill()` and `std::fill_n()` for cells of 4 bytes."""
    first, last, value = arguments
    start, cell = s.pointer(first.term), s.load(value, 4, 4)
    size = 4 * wide(last.term) if it.type.size else last.term - first.term
    is_whole = start.offset - start.part.start | size
    s.require("it is a range", And(Not(formula((last + cell).poison)), is_whole & 3 == 0, ULT(size, 1 << 16)))
    part = s.locate(first, size, 4, True).part
    assert not hasattr(part, "is_improved")
    s.memory[part] = Written(s.content(part), part.index(start.offset), resized(size, BITS), lambda _: cell)
    return s.point(s.moved(start, size, 1)) if it.type.size else None


def looked_up(s, it, arguments):
    table, indices = arguments
    return Value.join(Value.of(s.fresh("byte", 8), any_of([table.poison, it])) for it in indices.poisons)


def steps(world):
    """By symbol."""
    for step, count in STEPS.items():
        name = vars(step).get("symbol", f"{len(step.__name__)}{step.__name__}[IE]")
        found = sorted(filter(re.compile(rf"_ZN3bun4zstd\d+{world.namespace}L?{name}").match, world.module.bodies))
        assert len(found) == count, (name, found)
        yield from ((it, step(world, world.module.function(it))) for it in found)


def kernel(arch, namespace, kind, instance, parser):
    module = modules(arch)[1]
    all_ = dict(steps(World(module, namespace, kind.side, parser)))
    name, step = [it for it in all_.items() if type(it[1]) is kind][instance]
    contracts = {name: it.call for name, it in takewhile(lambda it: it[1] is not step, all_.items())}
    contracts |= {it: fill for it in module.bodies if re.match("_ZSt(4fillIPj[ij]|6fill_nIPjim)E", it)}
    if step.ignores_tables:
        contracts |= dict.fromkeys(
            ["llvm.x86.avx2.pshuf.b", "llvm.x86.ssse3.pshuf.b.128", "llvm.aarch64.neon.tbl1"], looked_up
        )
    return highway.kernel(
        modules(arch), name, *step.specification(), contracts=contracts, masks_hide=True, **step.options
    )


def wrapper(arch, namespace, best, function):
    rust, module = modules(arch)
    world = World(module, namespace, "Links")
    return function(partial(highway.kernel, modules(arch), best=best), rust, world, steps(world))


def functions():
    for (_, arch, best), namespace in zip(highway.TARGETS, ["N_AVX2", "N_SSSE3", "N_NEON_WITHOUT_AES"]):
        yield from (
            (f"{it.__name__}/{namespace}", partial(wrapper, arch, namespace, best, it))
            for it in wrappers.ALL[: 3 if best == highway.SSSE3 else None]
        )
        for step, count in STEPS.items():
            for it, parser in product(range(count), step.parsers):
                name = "/".join(map(str, [step.__name__, it, *[parser] * bool(parser), namespace]))
                yield name, partial(kernel, arch, namespace, step, it, parser)


def replayed(seed):
    rng = Random(seed)
    words = [rng.randbytes(rng.choice([3, 5, 9, 14, 25, 70])) for _ in range(9)] + [rng.randbytes(7) * 40]
    gaps = lambda: rng.randbytes(rng.choices([0, 1, 2, 25, 300], [40, 30, 20, 9, 1])[0])
    text = b"".join(rng.choices(words, [9] * 9 + [2])[0] + gaps() for _ in range(300))
    counts = pack("<384I", *(rng.randrange(99) for _ in range(384)))
    settings = pack("<I4B", seed % 7, 4 + seed % 3, [6, 12][seed % 2], seed % 5, 200 * (seed % 2))
    return bytes(64 * 5292 + 4096) + counts + bytes(3600) + settings + text[:1100] + bytes(44)


def replays():
    for arch in ("x64", "arm64"):
        yield f"replay/{arch}", partial(
            lambda it: highway.kernel(modules(it), "replay", [], None, [], None, masks_hide=True), arch
        ), replayed
