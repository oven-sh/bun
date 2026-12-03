"""`src/highway/deflate.rs` with `src/jsc/bindings/highway_deflate.cpp`, but for what has files of its own."""

from functools import cache

from z3 import And, BitVec, BitVecs, If, Implies, LShR, Not, Or, ULE, ULT

from prover.engine import NoProof
from prover.ir.engine import Loop
from prover.ir.memory import Cells, ForAll, Partial, Region, Struct
from prover.values import formula

from . import highway
from .highway import AVX2, bytes_, is_defined, noise, result

FUNCTIONS = {
    "end_of_run": "(a: &[u8], b: Range<u32>, c: u32) -> Option<u32> { end_of_run(a, b, c) }",
    "count": "(a: &[Token], b: &mut Frequencies) { count(a, b) }",
    "sum": "(a: &Frequencies) -> [Sums; 3] { sum(a) }",
    "unmade": "(a: &mut Dynamic) { *a = Dynamic::UNMADE }",
    "make": "(a: &mut Dynamic, b: &Frequencies) -> u32 { a.make(b) }",
    "start_block": "(a: &mut Dynamic, b: &mut Codes, c: &mut Bits) -> usize { a.start_block(b, c).len() }",
    "write": "(a: &[Token], b: &Codes, c: &mut [MaybeUninit<u8>], d: &mut Bits) -> usize"
    " { let mut it = std::io::BorrowedBuf::from(c); write(a, b, it.unfilled(), d); it.len() }",
    "parse": """(a: &Batch<'_>, b: u8, tables: &mut [Table], known: Option<&Frequencies>, price_per_byte: &mut u16,
    passes: u8, ladder: &mut [MaybeUninit<u8>; LADDER_LEN], c: Option<&mut Links>, d: u8, e: Costs,
    f: &mut [MaybeUninit<u8>; SCRATCH_LEN], g: &mut Vec<Token>) -> bool {
    let finder = match (b, tables) {
        (1, _) => Finder::Runs,
        (2, tables) => Finder::Tables(tables),
        (3, [table, ..]) => Finder::Samples(table),
        (4, [table, ..]) => Finder::Gaps(table),
        (5, tables) => Finder::Everything { tables, known, price_per_byte, passes, ladder },
        _ => Finder::Nothing,
    };
    parse(a, finder, c.map(|it| (it, d)), e, f, g).is_some()
}""",
}
REPLAY = """
#[repr(C)]
struct Replay(Frequencies, Codes, [u8; 896]);

#[unsafe(no_mangle)]
extern "C" fn prove_replay(it: &mut Replay) {
    let mut dynamic = Dynamic::UNMADE;
    let value = dynamic.make(&it.0).into();
    dynamic.start_block(&mut it.1, &mut Bits { value, count: 3 });
    it.2 = dynamic.header;
}

#[repr(C)]
struct ReplayParse([MaybeUninit<u8>; LADDER_LEN], [MaybeUninit<u8>; SCRATCH_LEN], [[u32; 256]; 2], [Token; 400], [u16; 1032], Frequencies, [u8; 4], [u8; 900]);

#[unsafe(no_mangle)]
unsafe extern "C" fn prove_replay_parse(it: &mut ReplayParse) {
    use core::mem::ManuallyDrop as Kept;
    let ReplayParse(ladder, scratch, [a, b], tokens, ring, known, [kind, c, d, e], bytes) = it;
    let table = |it: &mut [u32], gram_len| Table { entries: Vec::from_raw_parts(it.as_mut_ptr(), 256, 256), len: 256, gram_len };
    let mut tables = Kept::new([table(a, *c), table(b, 4)]);
    let mut links = Kept::new(Links { ring: Vec::from_raw_parts(ring.as_mut_ptr(), 0, 1032), ..Links::default() });
    let mut tokens = Kept::new(Vec::from_raw_parts(tokens.as_mut_ptr(), 0, 400));
    let end = if *kind == 5 { 330 } else { 804 };
    let batch = Batch {
        bytes, hashed: 128..end - 14, parsed: 131..end - 24, end, ends_input: *d & 1 != 0, expects_few_matches: false,
        were_tokens_few: true, is_hasty: *d & 2 != 0, max_distance: 700, stamp: 9000,
    };
    let costs = Costs { distances: [40; 16], short: [0; 16], long: [0; 16] };
    let known = (*d & 1 != 0).then_some(&*known);
    prove_parse(&batch, *kind, &mut *tables, known, &mut 500, 1, ladder, Some(&mut links), *e, costs, scratch, &mut tokens);
}
"""
nothing = lambda s: {}


@cache
def modules(arch):
    return highway.modules(arch, "deflate", FUNCTIONS, REPLAY)


def end_of_run(kernel, best):
    input_ = bytes_("input")
    enter = lambda s: s.call(input_, input_.stop, *BitVecs("start end distance", 32)) or {}
    turn = Loop("for (; at < end; at += 32)", lambda s: {"at": ULE(s["distance"], s["at"])}, lambda s: ~s["at"])
    return kernel("end_of_run", [input_], enter, [turn], nothing)


def tokens_():
    count = BitVec("count", 64)
    return noise("tokens", 4 * count, 4), count, {"count": ULT(count, 1 << 50)}


def count_(kernel, best):
    (tokens, count, facts), frequencies = tokens_(), noise("frequencies", 640, 2, True)

    def zeroed(end):
        def invariant(s):
            counts = s.part("counts")
            stop = counts.index(end(s, counts))
            return {
                "zeroed": ForAll(counts, lambda at: Implies(ULT(at, stop), Not(formula(counts.read(s, at).poison))))
            }

        return invariant

    def filling(s):
        first, last = (s.offset(it, s.part("counts")) for it in ("__first", "__last"))
        return {"first": And(first & 1 == 0, ULE(first, last))} | zeroed(lambda *_: first)(s)

    all_, up = zeroed(lambda s, counts: s.offset("others", counts) + 2176), lambda s: ~s["i"]
    cuts = [
        Loop("for (; __first != __last; ++__first)", filling, lambda s: ~s.offset("__first", s.part("counts"))),
        Loop("i < count; i += 2)", lambda s: {"i": And(s["i"] != 0, ULE(s["i"], count + 1))} | all_(s), up),
        Loop("i < 512 + 32 + 288", lambda s: {"i": s["i"] & (15 if best == AVX2 else 7) == 0} | all_(s), up),
        Loop("for (size_t i = 0; i < 256; i++)", variant=up),
    ]
    enter = lambda s: s.call(tokens, count, frequencies) or facts
    return kernel(
        "count", [tokens, frequencies], enter, cuts, nothing, variables={"counts": lambda: [Cells(0, 4352, 2, False)]}
    )


def sum_(kernel, best):
    sums, frequencies = result(36, 4), noise("frequencies", 640, 2)
    enter = lambda s: s.call(sums, frequencies) or {}
    return kernel("sum", [sums, frequencies], enter, [], lambda s: {"sums": is_defined(s, sums)})


def write(kernel, best):
    (tokens, count, facts), codes = tokens_(), noise("codes", 4100, 4)
    out = Region("out", Partial(0, BitVec("room", 64), 0)).parts[0]
    bits = Struct("bits", (16, 8, {"value": (0, 8), "count": (8, 8)}), is_writable=True)

    def is_written(s):
        whole, last = LShR(s["Write.position"], 3), s["last"]
        return lambda at: And(at < whole, at < last + 8)

    def between(s, left=0):
        next_ = s.offset("tokens", tokens)
        return {
            "tokens": And(next_ & 3 == 0, ULE(next_, tokens.stop), ULE(4 * left, tokens.stop - next_)),
            "position": ULE(s["position"], (1 << 35) - 64 * left),
            "written": ForAll(out, is_written(s)),
        }

    def in_pairs(s):
        progress = s.offset("tokens", tokens) + 4 * s["some"] > s["start"]
        return {"some": ULE(s["some"], 64)} | between(s, s["some"]) | {"progress": progress}

    def in_groups(s):
        group, last, (end, *copies) = s.offset("group", s.slot("staged")), s["last"], s.lanes("end", 8)
        if not hasattr(group, "as_long"):
            raise NoProof("the group is not known")
        done, staged = group.as_long() // 96 - 2, s.value("staged")[group.as_long() - 192 : group.as_long()]
        staged, fits = staged[32:96] + staged[128:], And([ULE(it, 50) for it in s.lanes("longest", 8)])
        starts = (
            staged[32:64].lanes(8) + staged[96:].lanes(8) + [If(ULT(LShR(end, 3), last + 8), LShR(end, 3), last + 8)]
        )
        before = is_written(s)
        return {
            "groups": And(s["groups"] == LShR(s["some"], 3) - done, ULE(done, LShR(s["some"], 3))),
            "tokens": s.offset("tokens", tokens) == s["start"] + 32 * done,
            "end": And(ULE(end, (1 << 34) + 8 + 512 * done), *(it == end for it in copies)),
            "longest": And([ULT(it, 256) for it in s.lanes("longest", 8)]),
            "defined": And([Not(formula(it)) for it in staged.poisons]),
            "starts": And([ULE(it, last) for it in starts[:-1]]),
            "no gaps": And([Implies(fits, ULE(b, a + 8)) for a, b in zip(starts, starts[1:])]),
            "written": ForAll(out, lambda at: Or(before(at), And(fits, at < starts[0]))),
        }

    group = lambda s: s.offset("group", s.slot("staged"))
    cuts = [
        Loop(
            "for (const uint32_t* end = tokens + count;",
            between,
            lambda s: ~s.offset("tokens", tokens),
            note=lambda s: {"start": s.offset("tokens", tokens)},
        ),
        Loop("for (; some >= 2; some -= 2", in_pairs, lambda s: s["some"]),
    ]
    if best == AVX2:
        forget = {"staged": [range(at + 32, at + 96, 8) for at in range(0, 960, 96)], "longest": 8, "group": 8}
        cases = lambda s: [group(s) == 96 * it for it in range(2, 11)]
        cuts.append(Loop("for (; groups != 0; groups--", in_groups, lambda s: ~group(s), cases, forget))
    enter = lambda s: s.call(tokens, count, codes, out, out.stop, bits) or facts
    postcondition = lambda s: {
        "len": ULE(s.result.term, out.stop),
        "written": ForAll(out, lambda at: at < s.result.term),
    }
    return kernel("write", [tokens, codes, out, bits], enter, cuts, postcondition)


def functions():
    return highway.for_targets(modules, [end_of_run, count_, sum_, write])
