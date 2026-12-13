"""`src/highway/inflate.rs` with `src/jsc/bindings/highway_inflate.cpp`, for any safe caller."""

from functools import cache, partial
from itertools import product
from pathlib import Path
from random import Random
from struct import pack_into

from z3 import And, BitVec, BitVecs, BitVecVal, Extract, If, LShR, Not, Or, UGE, UGT, ULE, ULT, URem, ZeroExt

from prover.ir.assembly import Block
from prover.ir.engine import Cut, Label, Loop, OptimizedLoop, Return
from prover.ir.memory import Bytes, Cells, ForAll, Hostile, Partial, Region, Struct
from prover.ir.semantics import undefined
from prover.values import Value

from . import highway
from .highway import AVX2, SSSE3, bytes_, is_defined, result, word
from .inflate_build import Building
from .inflate_write import Writing
from .zlib import copying

FUNCTIONS = {
    "is_supported": "() -> bool { highway_inflate_is_supported() }",
    "at": "(a: usize) -> Cursor { Cursor::at(a) }",
    "usual": "(a: &[u8; 256], b: u8, c: u8, d: u8) -> Usual { Usual::new(a, b, c, d) }",
    "look_up_one": "(a: &Tables, b: u64, c: &mut Cursor) -> u32 { a.look_up_one(b, c) }",
    "look_up": "(a: &Tables, b: &[u8], c: &mut [Cursor; LANES], d: &mut Tokens, e: Range<usize>) -> bool"
    " { a.look_up(b, c, d, e) }",
    "write_literals": "(a: &Tables, b: &Usual, c: &[u8], d: &mut usize, e: &mut Sheet<'_>, f: &mut isize) -> bool"
    " { a.write_literals(b, c, d, e, f) }",
    "slice": "(a: &mut [u8], b: Range<usize>, c: usize, d: usize, e: usize) -> Sheet<'_> { Sheet::slice(a, b, c, d, e) }",
    "behind": "(a: &mut Vec<u8>, b: usize, c: usize, d: usize) { Sheet::behind(a, b, c, d, |it| anything(it)) }",
    "push": "(a: &mut Sheet<'_>, b: u8) -> bool { a.push(b) }",
    "copy": "(a: &mut Sheet<'_>, b: usize, c: usize) -> bool { a.copy(b, c) }",
    "prefetch": "(a: &Sheet<'_>) { a.prefetch() }",
    "take_back": "(a: &mut Sheet<'_>, b: usize) { a.take_back(b) }",
    "write": "(a: &mut Tokens, b: &[Segment], c: &mut Sheet<'_>) -> Written { a.write(b, c) }",
    "build": "(a: &mut Tables, b: &Litlens, c: &Distances, d: u32, e: u32, f: &mut Tokens) -> Option<u32>"
    " { a.build((b, c), d, e, f) }",
    "precode": "(a: u64, b: &mut MaybeUninit<Precode>) -> bool { build_precode(a, b).is_some() }",
    "seek": "(a: &Tokens, b: usize, c: [usize; LANES]) -> [[u16; 2]; LANES] { a.seek(b, c) }",
    "push_literals": "(a: &mut Sheet<'_>, b: &Lane, c: Range<usize>) -> usize { a.push_literals(b, c) }",
}
LANES, ROWS, ENTRIES, ROOT_BITS_MAX = 5, 432, 1 << 14, 12
REACH, LAP_SPARE_LEN, SPARE_LEN = 1 << 15, 574, 352


@cache
def modules(arch):
    items = 'unsafe extern "C" { safe fn anything(it: &mut Sheet<\'_>); }'
    items += Path(__file__).with_name("inflate_replay.rs").read_text()
    return highway.modules(arch, "inflate", FUNCTIONS, items, ["zlib"])


def kernel(arch, *arguments, **options):
    return highway.kernel(modules(arch), *arguments, **options)


def numbers(arch, name, type_, is_writable=False):
    size, align, _ = modules(arch)[0].layout(f"inflate::{type_}")
    return Region(name, Hostile(0, size, is_writable), align=align).parts[0]


class Tables:
    def __init__(self, arch, is_writable=False):
        size, align, fields = modules(arch)[0].layout("inflate::Tables")
        root_bits, links = fields["root_bits"][0], fields["links"][0]
        self.root_bits = Bytes(root_bits, Value.of(BitVec("root_bits", 32)), is_writable, "root_bits")
        self.parts = [
            Hostile(0, root_bits, is_writable, name="entries"),
            self.root_bits,
            Hostile(root_bits + 4, links, name="gap"),
            Hostile(links, size, is_writable, 2, lambda it: ULT(it, ENTRIES), "links"),
        ]
        Region("tables", *self.parts, align=align)

    def invariant(self, s):
        return {"root_bits": ULE(Value(s.memory[self.root_bits]).term, ROOT_BITS_MAX)}


class Cursors(Struct):
    def __init__(self, arch, count):
        size, align, fields = modules(arch)[0].layout("inflate::Cursor")
        fields = {f"{name}{i}": (i * size + at, 8) for i in range(count) for name, (at, _) in fields.items()}
        super().__init__("cursors", (count * size, align, fields), is_writable=True)

    def invariant(self, s):
        return {it: ULT(s.field(self, it), ENTRIES) for it in self.fields if "index" in it}


def is_sheet(s, struct, out, may_be_ring):
    """For `out`, or its start."""
    start, len_, position, before_start, lap = (
        s.field(struct, it) for it in "start len position before_start lap".split()
    )
    is_ring = And(may_be_ring, UGT(lap, REACH), UGE(len_, LAP_SPARE_LEN), ULE(lap, len_ - LAP_SPARE_LEN))
    return {
        "bytes": And(s.offset(start, out) == out.start, ULE(len_, out.stop - out.start)),
        "position": ULE(position, len_),
        "lap": Or(lap == 0, is_ring),
        "before_start": And(before_start >= -len_, before_start <= lap),
        "initialized": ForAll(out, lambda at: at < out.start + position),
    }


class Sheet:
    """A slice has to stay initialized. Without laps, only what is within reach is copied."""

    def __init__(self, arch, is_slice):
        self.struct = Struct("sheet", modules(arch)[0].layout("inflate::Sheet"), is_writable=True)
        self.position, self.rest, self.is_slice = BitVec("position", 64), BitVec("rest", 64), is_slice
        tape = Partial(-self.position, self.rest, 0, ours=-self.position - BitVec("sheet.before_start", 64))
        self.out = Hostile(-self.position, self.rest, True) if is_slice else tape
        self.region, self.parts = Region("out", self.out), [self.struct, self.out]

    def enter(self, s):
        """Offsets into `out` count from the position."""
        s.set_field(self.struct, "start", self.region.anchor - self.position)
        s.set_field(self.struct, "position", self.position)
        s.set_field(self.struct, "len", self.position + self.rest)
        if not self.is_slice:
            s.set_field(self.struct, "lap", BitVecVal(0, 64))
        self.fixed = {it: s.field(self.struct, it) for it in self.struct.fields.keys() - {"position", "bytes"}}
        return {it: self.invariant(s)[it] for it in ("lap", "before_start")}

    def invariant(self, s):
        unchanged = And([s.field(self.struct, name) == it for name, it in self.fixed.items()])
        position = s.field(self.struct, "position")
        return is_sheet(s, self.struct, self.out, self.is_slice) | {
            "only the position changes": unchanged,
            "limit": Or(ULE(position, self.position), ULE(position, self.fixed["limit"])),
        }


def without_avx2(arch):
    """There are no `Tables` or `Tokens` then."""
    return kernel(
        arch, "is_supported", [], lambda s: s.call() or {}, [], lambda s: {"no": s.result.term == 0}, best=SSSE3
    )


def at(arch):
    fields = modules(arch)[0].layout("inflate::Cursor")[2]
    postcondition = lambda s: {"index": ULT(s.result.lanes(8)[fields["index"][0] // 8], ENTRIES)}
    return kernel(arch, "at", [], lambda s: s.call(BitVec("bit", 64)) or {}, [], postcondition)


def usual(arch):
    size, align, fields = modules(arch)[0].layout("inflate::Usual")
    new, literals = result(size, align), Region("literals", Hostile(0, 256)).parts[0]

    def postcondition(s):
        content = Value(s.memory[new][: fields["last"][0] + 1])
        return {"defined": Not(content.poison), "len": is_usual(content.lanes(1)[fields["len"][0]])}

    enter = lambda s: s.call(new, literals, *BitVecs("last first len", 8)) or {}
    return kernel(arch, "usual", [new, literals], enter, [], postcondition)


def is_usual(len_):
    return And(len_ != 0, ULE(len_, 8))


def slice_(arch):
    new, out = Struct("sheet", modules(arch)[0].layout("inflate::Sheet"), is_writable=True), bytes_("out")
    enter = lambda s: s.call(new, out, out.stop, *BitVecs("start end available max_distance lap", 64)) or {}
    new.initial = undefined(new.stop).bytes
    return kernel(
        arch, "slice", [new, out], enter, [], lambda s: is_sheet(s, new, out, True) | {"defined": is_defined(s, new)}
    )


def behind(arch):
    capacity, len_ = BitVecs("vec.capacity vec.len", 64)
    vec = Struct("vec", (24, 8, {"capacity": (0, 8), "start": (8, 8), "len": (16, 8)}), is_writable=True)
    out, layout = Region("out", Partial(0, capacity, 0)).parts[0], modules(arch)[0].layout("inflate::Sheet")

    def invariant(s):
        len_ = s.field(vec, "len")
        return {
            "allocation": And(s.offset(s.field(vec, "start"), out) == 0, s.field(vec, "capacity") == capacity),
            "len": ULE(len_, capacity),
            "initialized": ForAll(out, lambda at: at < len_),
        }

    def enter(s):
        s.set_field(vec, "start", out.region.anchor)
        s.call(vec, *BitVecs("room available max_distance", 64))
        return invariant(s)

    def anything(s, _, arguments):
        """Calls methods, and may swap it for a sheet that is elsewhere or empty."""
        sheet = s.slot("behind.sheet")
        sheet.fields, sheet.cell_sizes = layout[2], {}
        s.run.require_all(s, "sheet", lambda s: is_sheet(s, sheet, out, False) | {"defined": is_defined(s, sheet)})
        len_, position, is_same = s.field(sheet, "len"), s.fresh("position", 64), s.fresh("is_same", 1) == 1
        s.store(arguments[0], Value.join(Value.of(s.fresh("sheet", 64)) for _ in range(layout[0] // 8)), 8)
        out.fill(s, 0, len_, lambda at: ULT(at, position))
        is_there, now = s.field(sheet, "start") == out.region.anchor, s.field(sheet, "position")
        s.assume(And(ULE(position, len_), If(is_same, And(is_there, now == position), Or(Not(is_there), now == 0))))

    return kernel(arch, "behind", [vec, out], enter, [], invariant, contracts={"anything": anything})


def precode(arch, best=AVX2):
    columns = result(512, 1)
    enter = lambda s: s.call(BitVec("lens", 64), columns) or {}
    postcondition = lambda s: {"defined": Or(s.result.term == 0, is_defined(s, columns))}
    cuts = [Loop("symbol < sizeof(kShifts)", lambda s: {}, lambda s: ~s["symbol"])] * (best == AVX2)
    dead = ["assume_init_ref"] * (best != AVX2)
    return kernel(arch, "precode", [columns], enter, cuts, postcondition, best=best, dead=dead)


def seek(arch):
    found, tokens = result(20, 2), numbers(arch, "tokens", "Tokens")
    bits, rows = Region("bits", Hostile(0, 40), align=8).parts[0], BitVec("rows", 64)

    def enter(s):
        s.call(found, tokens, rows, bits)
        return {}

    def invariant(s):
        turns = Extract(15, 0, LShR(s["done"], 2 + ("x64" in arch)))
        return {"done": ULE(s["done"], s["rows"]), "counts": And([ULE(it, turns) for it in s.lanes("counts", 2)])}

    def postcondition(s):
        counts = Value(s.memory[found]).lanes(2)[::2]
        return {
            "found": is_defined(s, found),
            "counts": And([ULE(ZeroExt(48, LShR(it + 1, 1)), rows) for it in counts]),
        }

    cuts = [
        Loop("for (size_t done = 0; done + kGroup", invariant, lambda s: ~s["done"]),
        Cut("if (hn::GetLane(goes_on) >= 0)", forget={"goes_on": 2}),
    ]
    return kernel(arch, "seek", [found, tokens, bits], enter, cuts, postcondition)


def push_literals(arch, is_slice, best=AVX2):
    sheet, lane, first = Sheet(arch, is_slice), numbers(arch, "lane", "Lane"), BitVec("first", 64)

    def enter(s):
        s.call(sheet.struct, lane, first, BitVec("end", 64))
        return sheet.enter(s)

    def invariant(s):
        tokens, next_ = s["tokens"], s.offset("next", sheet.out)
        return {
            "row": s.offset("row", lane) == 4 * first + 2 * tokens,
            "tokens": And(tokens & 7 + 8 * ("x64" in arch) == 0, ULE(tokens, 16 * s["groups"])),
            "next": ULE(next_, 2 * tokens),
            "written": ForAll(sheet.out, lambda at: at < next_),
        }

    turn = Loop("for (; tokens < 16 * groups;", invariant, lambda s: ~s["tokens"])
    return kernel(
        arch, "push_literals", [*sheet.parts, lane], enter, [turn] * (best == AVX2), sheet.invariant, best=best
    )


def look_up_one(arch):
    tables, cursor = Tables(arch), Cursors(arch, 1)

    def enter(s):
        s.call(tables.parts[0], BitVec("bits", 64), cursor)
        return tables.invariant(s) | cursor.invariant(s)

    return kernel(arch, "look_up_one", [*tables.parts, cursor], enter, [], cursor.invariant, panics=["cursor.bit +="])


def look_up(arch):
    tables, cursors, input_ = Tables(arch), Cursors(arch, LANES), bytes_("input")
    tokens, first, end = numbers(arch, "tokens", "Tokens", True), BitVec("first", 64), BitVec("end", 64)

    def enter(s):
        s.call(tables.parts[0], input_, input_.stop, cursors, tokens, first, end)
        return tables.invariant(s) | cursors.invariant(s)

    def invariant(s, rows, indices, inputs):
        return {
            "rows": ULE(rows, end),
            "indices": And([ULT(it, ENTRIES) for it in indices]),
            "room": ULE(8 * rows + 8, input_.stop),
            "inputs": And([ULE(s.offset(it, input_), input_.stop - 8 * rows - 8) for it in inputs]),
        }

    def one_row(s):
        words, to = s.lanes("lanes", 8), {"to": s.offset("to", tokens) == 4 * (end - s["rows"])}
        return to | invariant(s, s["rows"], words[LANES : 2 * LANES], words[2 * LANES :])

    def three_rows(s):
        operands, left = block.operands(s), 4 * end - s.offset(block.operands(s)[11], tokens)
        to = {"to": And(left != 0, ULE(left, 4 * ROWS), URem(Extract(15, 0, left), 12) == 0)}
        return to | invariant(s, LShR(left, 2), operands[LANES : 2 * LANES], s.lanes("locals", 8)[1:-1])

    if "x64" in arch:
        block = Block("src/jsc/bindings/highway_inflate.cpp", "InflateLookUp", ["lzcnt"])
        cut, assembly = Label("1", three_rows, lambda s: ~s.offset(block.operands(s)[11], tokens)), {
            "InflateLookUp": block
        }
    else:
        cut, assembly = Loop("for (; rows != 0; rows--, to++)", one_row, lambda s: s["rows"]), {}
    parts = [*tables.parts, cursors, input_, tokens]
    return kernel(arch, "look_up", parts, enter, [cut], cursors.invariant, assembly=assembly)


def write_literals(arch, is_slice):
    tables, sheet, input_, bit, debt = Tables(arch), Sheet(arch, is_slice), bytes_("input"), word("bit"), word("debt")
    size, align, fields = modules(arch)[0].layout("inflate::Usual")
    len_, first, last = (BitVec(it, 8) for it in ("len", "first", "last"))
    rest = Value.join(map(Value.of, [len_, first, last])) + undefined(size - fields["last"][0] - 1)
    usual = Region("usual", Hostile(0, fields["len"][0]), Bytes(fields["len"][0], rest), align=align).parts

    def enter(s):
        s.call(tables.parts[0], usual[0], input_, input_.stop, bit, sheet.struct, debt)
        return tables.invariant(s) | sheet.enter(s) | {"len": is_usual(len_)}

    def progress(s, next_, bytes_per_turn, to, end):
        """At most so much is taken of either."""
        needed = bytes_per_turn * s["left"]
        return {
            "left": ULE(s["left"], 1024),
            "input": And(ULE(next_, input_.stop), ULE(next_ + needed, input_.stop)),
            "output": And(ULE(to, end), ULE(end, 8192 - needed), ULE(end + needed + 64, sheet.rest)),
            "written": ForAll(sheet.out, lambda at: at < to),
        }

    def few(s):
        to = s.offset("to", sheet.out)
        return progress(s, s.offset("next", input_), 8, to, to)

    def many(s):
        to, entry = s.offset("to", sheet.out), s["entry"]
        pending = {"count": ULE(s["count"], 32), "entry": Or(entry == 0, (entry - 256) & 0xFEC0 == 0)}
        end = to + s["count"] + ZeroExt(32, LShR(entry, 8) & 3)
        return pending | {"fewer": ULE(s["left"], 128)} | progress(s, LShR(s["from"], 3), 64, to, end)

    turn = "for (; left != 0; left--)"
    cuts = [
        Loop(turn, few, lambda s: s["left"], within="GuessFew"),
        Loop(turn, many, lambda s: s["left"], within="InflateGuess", defined=["from", "count", "to"]),
    ]

    def taken(s):
        to = s.offset("to", sheet.out)
        return {"written": ForAll(sheet.out, lambda at: at < to)}

    cuts.append(Return("const auto take = [&] {", taken))
    if "optimized" in arch:
        rotated = lambda it: lambda s: {"goes on": s["left"] != 0} | it(s)
        cuts = [OptimizedLoop(name, rotated(it), lambda s: s["left"]) for it, name in [(few, "bits"), (many, "from")]]
    parts = [*tables.parts, *sheet.parts, *usual, input_, bit, debt]
    return kernel(arch, "write_literals", parts, enter, cuts, sheet.invariant)


def write(arch, is_slice):
    sheet, written, count = Sheet(arch, is_slice), result(64, 8), BitVec("segments", 64)
    size, align, _ = modules(arch)[0].layout("inflate::Tokens")
    tokens = Region("tokens", Cells(0, size, 4), align=align).parts[0]
    segments = Region("segments", Hostile(0, 24 * count), align=8).parts[0]

    def enter(s):
        s.call(written, tokens, segments, count, sheet.struct)
        return sheet.enter(s) | {
            "segments": ULT(count, 1 << 50),
            "nothing is mapped in the first 32 KB": UGE(sheet.region.anchor, REACH),
        }

    def postcondition(s):
        words = Value(s.memory[written]).split(8)
        options = [words[:3], words[3:7], words[7:]]
        is_some = lambda it: And(it[0].term == 1, Not(Value.join(it).poison))
        return sheet.invariant(s) | {
            "defined": And(
                [Not(it[0].poison) for it in options] + [Or(it[0].term == 0, is_some(it)) for it in options[:2]]
            )
        }

    known = {
        "dead": ["kIsPlain && i <=", "(stage + sheet->written + i,", *[".checked_sub("] * (not is_slice)],
        "panics": ["2 * it.start"],
    }
    limit = BitVec("sheet.limit", 64)
    names, room = ["sources", "targets", "literals"], If(ULT(limit, sheet.position), 0, limit - sheet.position)
    rings = lambda: [Cells(256 * at, 256, 2, False, name=it) for at, it in enumerate(names)]
    cuts = Writing(
        16 if "x64" in arch else 8, tokens, sheet.out, room, modules(arch)[0].layout("inflate::RawSheet")[2]
    ).cuts()
    parts = [written, tokens, segments, *sheet.parts]
    return kernel(arch, "write", parts, enter, cuts, postcondition, variables={"rings": rings}, **known)


def build(arch):
    tables, litlens, distances = (
        Tables(arch, True),
        numbers(arch, "litlens", "Lists<304>"),
        numbers(arch, "distances", "Lists<48>"),
    )
    size, align, _ = modules(arch)[0].layout("inflate::Tokens")
    draft = Region("draft", Cells(0, size, 4), align=align).parts[0]

    def enter(s):
        s.call(tables.parts[0], litlens, distances, BitVec("input_len", 32), BitVec("shortest_length", 32), draft)
        return {}

    cuts = Building(8 if "x64" in arch else 4, draft, modules(arch)[1]).cuts()
    parts = [*tables.parts, litlens, distances, draft]
    postcondition = lambda s: tables.invariant(s) | {"defined": Or(s.result[:4].term == 0, Not(s.result.poison))}
    return kernel(arch, "build", parts, enter, cuts, postcondition, opaque=["inflateReversed"])


def method(name, argument_bits, cuts, arch, is_slice):
    sheet = Sheet(arch, is_slice)

    def enter(s):
        s.call(sheet.struct, *(BitVec(f"argument{i}", it) for i, it in enumerate(argument_bits)))
        return sheet.enter(s)

    dead = ["prefetch(to, offset);", "if let Some(offset) =", *["self.lap"] * (not is_slice)]
    return kernel(arch, name, sheet.parts, enter, cuts(sheet), sheet.invariant, dead=dead)


def functions():
    methods = {"push": [8], "copy": [64, 64], "prefetch": [], "take_back": [64]}
    on_sheets = {
        it: partial(method, it, bits, (lambda it: copying(it.out)) if it == "copy" else lambda _: [])
        for it, bits in methods.items()
    }
    on_sheets |= {it.__name__: it for it in [push_literals, write_literals, write]}
    yield "is_supported/ssse3", partial(without_avx2, "x64-checks-on")
    yield "precode/ssse3", partial(precode, "x64-checks-on", SSSE3)
    yield "push_literals/ssse3", partial(push_literals, "x64-checks-on", False, SSSE3)
    # What would not be safe if a load from the input were repeated.
    for arch in ("x64-checks-on-optimized", "arm64-checks-on-optimized"):
        yield f"write_literals/tape/{arch}", partial(write_literals, arch, False)
    # What does not panic does the same without overflow checks.
    for arch, checks in product(("x64", "arm64"), ("on", "off")):
        arch = f"{arch}-checks-{checks}"
        for it in [at, usual, slice_, behind, precode, seek, look_up, build] * (checks == "on") + [look_up_one]:
            yield f"{it.__name__}/{arch}", partial(it, arch)
        for name, kind in product(on_sheets if checks == "on" else ["write"], ("slice", "tape")):
            yield f"{name}/{kind}/{arch}", partial(on_sheets[name], arch, kind == "slice")


def replayed(arch, seed):
    """Codes like those of a stream, and noise for input."""
    rng, (size, _, fields) = Random(seed), modules(arch)[0].layout("inflate::Replay")
    data = bytearray(fields["tokens"][0]) + rng.randbytes(size - fields["tokens"][0])
    number = lambda base, extra_bits: (2 * base + (1 << extra_bits)) << 16 | extra_bits
    lengths = [0x80 + (3 + it << 8) + number(it // 24 * 96, it // 6) for it in range(29 * (seed % 4 != 3))]
    litlens = lengths + [it << 16 | 256 for it in range(256)] + [0x1C0]
    distances = [0x40 | number((2 + it % 2 << it // 2) // 2, max(it // 2 - 1, 0)) for it in range(30)]
    for name, entries, room in [("litlens", litlens, 304), ("distances", distances, 48)]:
        lens = [1, 1]
        while len(lens) < len(entries):
            lens.sort()
            split = lens.pop(rng.choice([0, 0, 0, -1]) if lens[-1] < 13 and seed % 4 != 3 else 0)
            lens += [split + 1] * 2
        ends = [room * it for it in range(16)]
        for len_, entry in zip(rng.sample(lens, len(lens)), entries):
            pack_into("<I", data, fields[name][0] + 4 * ends[len_], entry)
            ends[len_] += 1
        pack_into("<16H", data, fields[name][0] + 64 * room, *ends)
    pack_into("<QQ", data, fields["lap"][0], 33_152 * (seed % 3 == 1), REACH >> (seed % 3 == 2))
    pack_into("<3B", data, fields["usual"][0], 100 + seed % 2 * 150, 0, 8)
    return bytes(data)


def replays():
    for arch in ("x64-checks-on", "arm64-checks-on"):
        make = lambda arch=arch: kernel(arch, "replay", [], None, [], None, assembly=look_up(arch).assembly)
        yield f"replay/{arch}", make, partial(replayed, arch)
