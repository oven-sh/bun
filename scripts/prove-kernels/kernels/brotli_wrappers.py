"""All safe functions of `src/highway/brotli_decoder.rs` keep up what the assembly needs, whoever calls them."""

import re
from functools import cache, partial

import z3
from z3 import And, BitVec, BitVecVal, Bool, Concat, If, Implies, LShR, Not, Or, UGE, UGT, ULE, ULT

from prover.boundary import Boundary
from prover.build import ROOT
from prover.ir.build import rust_module
from prover.ir.engine import Cut, Kernel, Loop
from prover.ir.memory import Bytes, Cells, ForAll, Hostile, Partial, Pointer, Region, Struct
from prover.ir.semantics import undefined, wrapped
from prover.values import Value, formula, known

from . import brotli_enter
from .brotli_machine import FEATURES, FILE, ascending, wide

FUNCTIONS = {
    "extend": "(a: *mut u8, b: usize, c: usize, d: usize) -> usize {"
    " let mut it = core::mem::ManuallyDrop::new(unsafe { Vec::from_raw_parts(a, b, c) });"
    " extend_unzeroed(&mut it, d); it.len() }",
    "destination": "(a: &mut [MaybeUninit<u8>], b: isize) -> Destination"
    " { Destination::new(&mut std::io::BorrowedBuf::from(a).unfilled(), b) }",
    "symbol_default": "() -> u32 { Symbol::default().0 }",
    "symbol_new": "(a: u32, b: u32) -> u32 { Symbol::new(a, b).0 }",
    "symbol_link": "(a: usize, b: u32) -> u32 { Symbol::link(a, b).0 }",
    "for_literal": "(a: u8, b: u32, c: bool, d: &ContextParts) -> u32 { Symbol::for_literal(a, b, c, d).0 }",
    "context_parts": "(a: &[u8; 256], b: &[u8; 256]) -> ContextParts { ContextParts::new(a, b) }",
    "command_default": "() -> Command { Command::default() }",
    "command_new": "(a: u8, b: u8, c: u8, d: u16, e: u8, f: u32) -> Command"
    " { Command::new(a, [b, c], d, e).with_code_length(f) }",
    "command_link": "(a: usize, b: u32) -> Command { Command::link(a, b) }",
    "distance_default": "() -> Distance { Distance::default() }",
    "distance_new": "(a: u32, b: u32, c: u32) -> Distance { Distance::new(a, b).with_code_length(c) }",
    "from_recent": "(a: u8, b: i8, c: u32) -> Distance { Distance::from_recent(a, b).with_code_length(c) }",
    "distance_link": "(a: usize, b: u32) -> Distance { Distance::link(a, b) }",
    "code_length": "(a: u8, b: u8) -> CodeLength { CodeLength::new(a, b) }",
    "new_lists": "() -> Option<Box<SymbolLists>> { SymbolLists::new() }",
    "clear": "(a: &mut SymbolLists, b: u32, c: u8) { a.clear(b, c) }",
    "set": "(a: &mut SymbolLists, b: u32, c: u32, d: u32, e: u32, f: u32) { a.set(b.to_le_bytes(), [c, d, e, f]) }",
    "of_length": "(a: &SymbolLists, b: u32) { for it in a.of_length(b) { core::hint::black_box(it); } }",
    "percent_beyond": "(a: &SymbolLists) -> u32 { a.percent_beyond(Root::Bits8) }",
    "usual_length": "(a: &SymbolLists) -> u32 { a.usual_length() }",
    "only_symbol": "(a: &SymbolLists) -> u32 { a.only_symbol().unwrap_or(0) }",
    "bits_for_length": "(a: &SymbolLists, b: u64) -> u32 { a.bits_for_length(b) }",
    "push_length": "(a: &mut SymbolLists, b: u64) -> Option<bool> { a.push_length(b) }",
    "read_lengths": "(a: &mut SymbolLists, b: &mut Input<'_>) -> Option<bool> { a.read_lengths(b) }",
    "format": "(a: &[(u16, u8); 24], b: &'static [u8], c: &[u8; 32], d: &[Transform; TRANSFORMS]) -> Format"
    " { Format::new(a, b, *c, d) }",
    "begin": "<'a>(a: &mut Option<Machine<'a>>, b: &MetaBlock<'a>, c: &'a SymbolTree) -> bool"
    " { Machine::begin(a, b, c).is_some() }",
    "set_literal_tree": "<'a>(a: &mut Machine<'a>, b: &'a SymbolTree) { a.set_literal_tree(b) }",
    "set_literal_trees": "<'a>(a: &mut Machine<'a>, b: &'a SymbolTree) -> bool { a.set_literal_trees(b); true }",
    "literal_trees": "(a: &Machine<'_>) -> bool { a.literal_trees().is_some() }",
    "set_command_tree": "(a: &mut Machine<'_>, b: usize) { a.set_command_tree(b); }",
    "set_distance_trees": "(a: &mut Machine<'_>, b: u32) { a.set_distance_trees(b.to_le_bytes()); }",
    "can_run": "(a: &Machine<'_>, b: usize, c: usize) -> bool { a.can_run(b, c) }",
    "run": """(a: &mut Machine<'_>, b: &mut Progress<'_>, c: &mut [u8], d: usize, e: usize, f: usize, g: bool) -> [u32; 5] {
        match a.run(b, c, [d, e, f], g) {
            None => [0; 5],
            Some(Unfinished::Nothing) => [1; 5],
            Some(Unfinished::Literals { count, distance_context, copy_length }) => [2, count, distance_context, copy_length, 0],
            Some(Unfinished::Copy { distance, is_repeat, length }) => [3, distance, is_repeat.into(), length, 0],
        }
    }""",
}


@cache
def module(arch, checks_overflow):
    items = "".join(f"#[unsafe(no_mangle)]\nfn prove_{name}{rest}\n" for name, rest in FUNCTIONS.items())
    return rust_module(arch, {FILE: items}, *["-Coverflow-checks=on"] * checks_overflow)


@cache
def assembly(kernel, *arguments):
    kernel = kernel(*arguments)
    return Boundary(kernel), kernel.entries[0].__self__


def has_feature(s, call, _):
    """In place of `std_detect::detect::cache::test`."""
    m = s.frame.function.module
    node = m.field_of(call.metadata["dbg"], "inlinedAt")
    while not (name := m.field_of(node, "name")):
        node = m.field_of(node, "scope")
    return wrapped(Bool("has " + name.rstrip("1")))


def result(size, align):
    return Region("result", Bytes(0, undefined(size), True), align=align).parts[0]


def numbers(name, size, cell_size, poison=False):
    return Value.join(Value.of(BitVec(f"{name}{at}", 8 * cell_size), poison) for at in range(size // cell_size))


def set_bytes(s, struct, part):
    at = struct.fields["bytes"][0]
    s.content(struct, to_change=True)[at : at + 16] = (Value.of(part.region.anchor) + Value.of(part.stop)).bytes


def as_pointer(s, address, part):
    offset = s.fresh("offset", 64)
    s.assume(address == part.region.anchor + offset)
    return Pointer(part.region, offset, part.start, 1)


class World:
    """Regions of LLVM IR in the places of those of the assembly."""

    def __init__(self, arch, checks_overflow=False, kernel=None):
        self.arch, self.module, self.parts, self.ends = arch, module(arch, checks_overflow), [], []
        self.boundary, self.data = assembly(*[kernel] if kernel else [brotli_enter.kernel, arch])
        self.has_features = And([Bool(f"has {it}") for it in FEATURES if arch == "x64"])

    def layout(self, name):
        return self.module.layout(f"brotli_decoder::{name}")

    def place(self, region, *parts, align=1):
        Region(region.name, *parts, align=align).anchor = region.base
        self.parts += parts
        if z3.is_const(region.end):
            self.ends.append((region.end, region.base + parts[-1].stop))
        return parts[0]

    def translated(self, conditions):
        return {name: z3.substitute(formula(it), *self.ends) for name, it in conditions.items()}

    def kernel(self, name, enter, postcondition, cuts=(), **options):
        def in_memory(s):
            s.assume(And([it.region.position() for it in self.parts]))
            return enter(s)

        contracts = {it: has_feature for it in self.module.bodies if it.endswith("5cache4test")}
        options["contracts"] = contracts | options.get("contracts", {})
        return Kernel(
            name, self.module.function(f"prove_{name}"), self.parts, [in_memory], cuts, postcondition, **options
        )


def constructor(name, holds, arch):
    """Of an entry, from any numbers."""
    w = World(arch)

    def enter(s):
        s.call(*(BitVec(it.value, it.type.bits) for it in s.run.kernel.function.parameters))
        return {}

    is_entry = lambda s: {holds: And(Not(formula(s.result.poison)), getattr(w.data, holds)(s.result.term))}
    return w.kernel(name, enter, is_entry, may_panic=True)


def extend(arch):
    w, len_ = World(arch, True), BitVec("len", 64)
    [room] = w.parts = [Region("room", Partial(0, BitVec("capacity", 64), 0)).parts[0]]
    enter = lambda s: s.call(room, len_, room.stop, BitVec("wanted", 64)) or {"len": ULE(len_, room.stop)}
    postcondition = lambda s: {"len": ascending(len_, s.result.term, room.stop)}
    is_empty = lambda s, call, _: s.require("only a comment", bool(re.fullmatch(r"/\*[^*]*\*/", call.detail.value[0])))
    return w.kernel("extend", enter, postcondition, contracts={"asm prove_extend": is_empty})


def destination(arch):
    w = World(arch, True)
    [room] = w.parts = [Region("room", Partial(0, BitVec("capacity", 64), 0)).parts[0]]
    return w.kernel("destination", lambda s: s.call(room, room.stop, BitVec("first", 64)) or {}, lambda s: {})


def are_context_parts(w, value):
    fields = w.layout("ContextParts")[2]
    by_byte, literals = (value[at : at + size] for at, size in (fields["by_byte"], fields["literals"]))
    return {
        "initialized": Not(formula(value.poison)),
        "by byte": And([w.data.is_context_part(it, BitVecVal(at, 16)) for at, it in enumerate(by_byte.lanes(1))]),
        "literals": And([w.data.is_symbol(it) for it in literals.lanes(4)]),
    }


def some_context_parts(w):
    size, align, _ = w.layout("ContextParts")
    w.parts.append(Region("parts", Bytes(0, numbers("part", size, 4)), align=align).parts[0])
    return w.parts[-1]


def context_parts(arch):
    w = World(arch)
    made, given = result(*w.layout("ContextParts")[:2]), [Hostile(0, 256), Hostile(0, 256)]
    w.parts += [made, *(Region(f"given{at}", it).parts[0] for at, it in enumerate(given))]
    enter = lambda s: s.call(*w.parts) or {}
    return w.kernel("context_parts", enter, lambda s: are_context_parts(w, Value(s.memory[made])), may_panic=True)


def for_literal(arch):
    w = World(arch)
    parts = some_context_parts(w)

    def enter(s):
        s.call(BitVec("literal", 8), BitVec("length", 32), z3.ZeroExt(7, BitVec("is_usual", 1)), parts)
        return are_context_parts(w, Value(parts.initial))

    return w.kernel("for_literal", enter, lambda s: {"symbol": w.data.is_symbol(s.result.term)})


def rows_fit(table, value):
    """All of them, where the table of the assembly is."""
    rows = [(it, table.base + at * table.row_size) for at, it in enumerate(value.split(table.row_size))]
    is_set = lambda row: Not(formula(row[: table.row_size - table.padding].poison))
    return And([And(is_set(row), table.invariant(row.term, at)) for row, at in rows])


def format_(arch):
    w = World(arch)
    d, (_, align, fields) = w.data, w.layout("Format")
    made = {name: Bytes(at, undefined(size), True, name) for name, (at, size) in fields.items()}
    w.place(d.format, *made.values(), align=align)
    words = w.place(d.words, Hostile(0, BitVec("words.len", 64)))
    row, padding = d.transforms.row_size, d.transforms.padding
    transforms = Value.join(
        numbers(f"t{it}.", row - padding, 1) + undefined(padding) for it in range(d.constants["TRANSFORMS"])
    )
    codes = Value.join(numbers(f"c{it}.", 3, 1) + undefined(1) for it in range(24))
    given = {"codes": (codes, 2), "bits": (numbers("bits", 32, 1), 1), "transforms": (transforms, row)}
    given = [Region(name, Bytes(0, value), align=align).parts[0] for name, (value, align) in given.items()]
    w.parts += given

    end_of = lambda it, length: LShR(it, 8) + (length << (it & 0xFF))

    def summed(s):
        length, start, cells = s["length"], s["start"], list(enumerate(Value(s.memory[made["word_lengths"]]).lanes(4)))
        fits = lambda i, it: And(
            ULE(it & 0xFF, 11), ULE(end_of(it, i), start), Implies(length == i + 1, end_of(it, i) == start)
        )
        facts = {f"length {i}": Implies(ULT(i, length), fits(i, it)) for i, it in cells[4:25]}
        return facts | {"length": ascending(4, length, 25), "start": ULE(wide(start), length << 16)}

    def postcondition(s):
        field = lambda name: Value(s.memory[made[name]])
        padding = d.words.base + wide(end_of(field("word_lengths").lanes(4)[24], 24))
        facts = {it.name: rows_fit(it, field(it.name)) for it in d.format.parts}
        facts["words"] = And(field("words").term == Concat(words.stop, d.words.base), d.has_words())
        return {name: z3.substitute(it, (d.padding, padding)) for name, it in w.translated(facts).items()}

    enter = lambda s: s.call(made["inserts"], given[0], words, words.stop, *given[1:]) or {}
    cuts = [Loop("while length <= 24 {", summed, lambda s: ~s["length"])]
    return w.kernel("format", enter, postcondition, cuts, may_panic=True)


class Machine(World):
    def __init__(self, arch, checks_overflow=False, is_running=False):
        super().__init__(arch, checks_overflow)
        d, (size, align, self.fields) = self.data, self.layout("Machine")
        self.counts = {it: BitVec(f"{it.name}.len", 53) for it in (d.commands, d.distances)}
        for it, count in self.counts.items():
            self.place(it, Hostile(0, 8 * wide(count), False, 8, lambda row, it=it: it.invariant(row, None)), align=8)
        self.words = self.place(d.words, Hostile(0, BitVec("words.len", 64)))
        at, (format_size, format_align, _) = self.layout("Format")[2]["words"][0], self.layout("Format")
        words = Value.of(Concat(self.words.stop, d.words.base)) + undefined(format_size - at - 16)
        self.place(d.format, Hostile(0, at), Bytes(at, words), align=format_align)
        self.context_parts = some_context_parts(self)
        initial = undefined(size)
        for name, (at, field_size) in self.fields.items():
            cell_size = {"in_contexts": 1, "context_parts": 1, "history": 4}.get(name, min(field_size, 8))
            poison = {"history": True, "copy_length": True}.get(name, name in BY_CONTEXT and Not(d.has_contexts))
            initial.bytes[at : at + field_size] = numbers(f"machine.{name}", field_size, cell_size, poison).bytes
        at = self.fields["literal_trees"][0]
        initial.bytes[at : at + 8] = initial[at : at + 8].poisoned([False] * 8).bytes
        at, history_size = self.fields["history"]
        self.history = Cells(at, history_size, 4, is_initialized=False, name="history")
        behind = [self.history, Bytes(self.history.stop, initial[self.history.stop :])]
        self.machine = Bytes(0, initial[:at] if is_running else initial, True)
        self.place(d.machine, self.machine, *behind * is_running, align=align)

    def value(self, s, name):
        at, size = self.fields[name]
        return Value(s.memory[self.machine][at : at + size])

    def field(self, s, name):
        return self.value(s, name).term

    def set_fields(self, s):
        """To what they are known to be."""
        known_ = self.data.fixed_fields() | {it.name: Concat(wide(n), it.base) for it, n in self.counts.items()}
        known_["parts_to_copy"] = If(Bool("parts are copied"), 0, self.context_parts.region.anchor)
        for name, term in self.translated(known_).items():
            at, size = self.fields[name]
            s.content(self.machine, to_change=True)[at : at + size] = Value.of(term).bytes

    def view(self, s):
        """For conditions that are written for the assembly."""
        world = self

        class View:
            ghosts = s.ghosts

            def __getitem__(self, region):
                return s.ghosts[region.name].term

            def field(self, struct, name):
                cells = world.value(s, name).lanes(struct.fields[name].cell_size)
                return cells if len(cells) > 1 else cells[0]

        return View()

    def has_trees(self, s):
        return And([rows_fit(getattr(self.data, it), self.value(s, it)) for it in BY_CONTEXT])

    def invariant(self, s, has_contexts=None):
        d, f = self.data, partial(self.field, s)
        has_contexts = d.has_contexts if has_contexts is None else has_contexts
        plain = self.fields.keys() - {*BY_CONTEXT, "history", "copy_length"}
        literals, distances = self.value(s, "in_contexts").lanes(1)
        return self.translated(
            d.is_machine(self.view(s))
            | {name: f(name) == it for name, it in d.fixed_fields().items() if name != "words"}
            | {it.name: f(it.name) == Concat(wide(count), it.base) for it, count in self.counts.items()}
            | {
                "dictionary": Or(f("dictionary_len") == 0, And(d.dictionary.facts())),
                "first word": f("words") == d.words.base,
                "initialized": And([Not(formula(self.value(s, it).poison)) for it in plain]),
                "features": self.has_features,
                "first tree": rows_fit(d.literal_trees, self.value(s, "literal_trees")[:8]),
                "other trees": Implies(has_contexts, self.has_trees(s)),
                "booleans": And(ULE(literals, 1), ULE(distances, 1)),
                "in contexts": Implies(Or(literals != 0, f("parts_to_copy") == 0), has_contexts),
                "parts": Or(f("parts_to_copy") == 0, f("parts_to_copy") == self.context_parts.region.anchor),
                "overruns": And(ULE(f("overruns"), 3), ULE(f("max_ratio"), 20)),
                "reach": f("max_backward_distance") == REACH,
            }
        )

    def some_tree(self):
        self.parts.append(Region("tree", Hostile(0, self.data.trees.table_size), align=4).parts[0])
        return self.parts[-1], {"a tree": self.data.trees.starts_at(self.parts[-1].region.anchor)}


BY_CONTEXT, REACH = ("context_parts", "literal_trees"), BitVec("reach", 64)


def begin(arch):
    w = Machine(arch)
    d, (tree, is_tree) = w.data, w.some_tree()
    dictionary = w.place(d.dictionary, Hostile(0, BitVec("dictionary.len", 64)))
    of = Struct("of", w.layout("MetaBlock"))
    w.parts.append(of)

    def enter(s):
        for it, count in (w.counts | {d.dictionary: dictionary.stop}).items():
            s.set_field(of, it.name.replace("dict", "padded_dict"), Concat(wide(count), it.base))
        s.set_field(of, "format", d.format.base)
        s.set_field(of, "max_backward_distance", REACH)
        s.set_field(of, "context_parts", w.context_parts.region.anchor)
        s.call(w.machine, of, tree)
        roots = {
            it: Or([s.field(of, it) == mask for mask in (0xFF, 0x1FF, 0x3FF)])
            for it in ("literal_root", "command_root")
        }
        return is_tree | roots | w.translated({"words": d.has_words()})

    def postcondition(s):
        pairs = zip(Value(s.memory[w.machine]).split(8), Value(w.machine.initial).split(8))
        is_untouched = And([Or(formula(b.poison), a.term == b.term) for a, b in pairs])
        facts = {name: Implies(s.result.term != 0, it) for name, it in w.invariant(s, False).items()}
        return facts | {"or else untouched": Or(s.result.term != 0, is_untouched)}

    w.machine.leave = lambda s: None
    return w.kernel("begin", enter, postcondition)


def method(name, argument_bits, arch):
    """Those that hand out the trees return whether they do."""
    w = Machine(arch)
    tree, is_tree = w.some_tree()

    def enter(s):
        w.set_fields(s)
        s.call(w.machine, *(BitVec(f"argument{i}", it) if it else tree for i, it in enumerate(argument_bits)))
        return w.invariant(s) | is_tree | are_context_parts(w, Value(w.context_parts.initial))

    def postcondition(s):
        if "literal_trees" not in name:
            return w.invariant(s)
        return w.invariant(s, Or(w.data.has_contexts, s.result.term != 0))

    return w.kernel(name, enter, postcondition)


class Window(Hostile):
    """As a `Ring`, which Rust only reads here."""

    def __init__(self, ring, view):
        super().__init__(0, BitVec("window.len", 64))
        self.ring, self.view = ring, view

    def load(self, state, pointer, size, lane_size):
        clean = self.ring.initialized_len(self.view(state), self.ring.base + pointer.offset, size)
        return super().load(state, pointer, size, lane_size).poisoned([known(ULE(clean, it)) for it in range(size)])


class Unchecked(dict):
    """The machine keeps a pointer to `padded`, which the next run replaces."""

    def __setitem__(self, name, depth):
        if not name.endswith("%padded"):
            super().__setitem__(name, depth)


def effect_of_run(c, first, position, len_, was_spoilt, spoilt, limit, only_literals, is_unfinished):
    """In terms of positions."""
    return And(
        ascending(first, position, len_),
        Or(position == first, ULT(position, limit + If(only_literals, BitVecVal(0, 64), c["SLACK"] - 24))),
        Implies(is_unfinished, ULT(position, limit)),
        Or(spoilt == was_spoilt, And(ULE(spoilt, position + c["SPOILT"]), ULE(spoilt, limit + c["SLACK"]))),
    )


def run(arch, checks_overflow):
    w = Machine(arch, checks_overflow, is_running=True)
    d, c, ring = w.data, w.data.constants, w.data.window
    window, src = w.place(ring, Window(ring, w.view)), Region("src", Hostile(0, BitVec("src.len", 64))).parts[0]
    size, align, fields = w.layout("Progress")
    start, recent = fields.pop("input")[0], fields["recent"][0]
    fields |= {name: (start + at, size) for name, (at, size) in w.layout("Input")[2].items()}
    progress = Struct("progress", (size, align, fields), {"bytes": 8, "remaining": 4, "recent": 4}, True)
    unfinished, padded = result(20, 4), Partial(0, 3 * c["MIN_INPUT"] + 8, 0)
    w.parts += [src, progress, unfinished]
    limit, lap, first = BitVec("limit", 64), BitVec("lap", 64), BitVec("progress.position", 64)
    only_literals, at_first = BitVec("only_literals", 1), numbers("at_first", 12, 4)
    shared = {str(it.base) for it in d.regions} - {"input.base", "dictionary.base"}
    shared |= {"has_contexts", "words.padding", "window.lap"}

    def are_untouched(s):
        start, stop = w.fields[BY_CONTEXT[0]][0], sum(w.fields[BY_CONTEXT[1]])
        return Value(s.memory[w.machine][start:stop]).term == Value(w.machine.initial[start:stop]).term

    def is_machine(s):
        return w.invariant(s) | {"first tree": True, "other trees": are_untouched(s)}

    def has_output(s):
        view, position = w.view(s), s.field(progress, "position")
        return w.translated(
            {
                "written": Or(UGT(position, window.stop), ascending(ring.base + position, view[ring])),
                "within": ULE(view[ring], ring.end),
                "nothing stale is near": d.nothing_stale_is_near(view, ring.base + position, lap),
            }
        )

    def invariant(s):
        bytes_, len_ = s.field(progress, "bytes")
        position, spoilt = s.field(progress, "position"), ring.spoilt(s)
        return (
            is_machine(s)
            | has_output(s)
            | {
                "recent": And([Not(formula(it)) for it in Value(s.memory[progress])[recent : recent + 16].poisons]),
                "input": And(s.offset(bytes_, src) == src.stop - len_, ULE(len_, src.stop)),
                "position": Or(position == first, And(ULE(first, position), ULT(position, limit + c["SLACK"] - 24))),
                "after literals": Or(only_literals == 0, position == first, ULT(position, limit)),
                "remaining": And([ULE(a, b) for a, b in zip(s.field(progress, "remaining"), at_first.lanes(4))]),
                "spoilt": Or(
                    spoilt == ring.first_spoilt,
                    And(ULE(spoilt, ring.base + position + c["SPOILT"]), ULE(spoilt, ring.base + limit + c["SLACK"])),
                ),
            }
        )

    def enter(s):
        s.run.depths = Unchecked()
        ring.enter(s)
        w.set_fields(s)
        set_bytes(s, progress, src)
        s.set_field(progress, "remaining", at_first.term)
        arguments = [window.stop, limit, lap, BitVec("meta_block_end", 64), z3.ZeroExt(7, only_literals)]
        s.call(unfinished, w.machine, progress, window, *arguments)
        facts = is_machine(s) | w.translated(d.addresses_are_usual()) | has_output(s)
        return facts | ({"the position is not huge": ULT(first, 1 << 62)} if checks_overflow else {})

    def cross(s, call, arguments):
        input_, len_ = s.lanes("input", 8)
        part, index = s.span(Value.of(input_), len_, False), s.fresh("index", 64)
        is_set = part.initialized(s)(s.offset(input_, part) + index)
        s.require("the input is initialized", Implies(ULT(index, len_), is_set))
        s.assume(part.region.position())
        output, ceiling = w.field(s, "output"), w.field(s, "limit") + c["MIN_ROOM"] + c["SLACK"]
        s.require(
            "it stays in its part", And(ULE(ring.base + first, output), ULE(ceiling, ring.base + limit + c["SLACK"]))
        )
        s.require("the processor is checked", w.has_features)
        s.require("the trees are untouched", are_untouched(s))
        history = {it: w.history.read(s, BitVecVal(4 * at, w.history.bits)) for at, it in enumerate(d.history.names)}
        inputs, outputs = w.boundary.registers(call)
        named = (
            s.ghosts | history | {"history": Value.of(d.history.base + d.history.span)} | dict(zip(inputs, arguments))
        )

        def read(key):
            kind, name, at, size = key
            return Value(s.memory[w.machine][at : at + size]) if kind == "memory" else named[name]

        witnesses = [
            (d.input.base, input_),
            (d.input.end, input_ + len_),
            (ring.floor, output),
            (ring.ceiling, ceiling),
        ]
        witnesses += [
            (it, If(w.field(s, "dictionary_len") == 0, 1, it)) for it in (d.dictionary.base, d.dictionary.end)
        ]
        after = w.boundary.cross(s, read, witnesses + w.ends, shared)
        for (kind, name, at, size), value in after.items():
            if kind == "memory":
                s.content(w.machine, to_change=True)[at : at + size] = value.bytes
            elif name in ring.names:
                s.ghosts[name] = value
        recent, at = as_pointer(s, w.field(s, "last_distance") - 12, w.history), w.fields["last_distance"][0]
        s.content(w.machine, to_change=True)[at : at + 8] = s.point(s.moved(recent, 12)).bytes
        s.memory[w.history] = w.history.initial
        known_from = as_pointer(s, after["ghosts", "history", 0, 8].term - d.history.span, w.history)
        w.history.store(s, known_from, Value.join(after["ghosts", it, 0, 4] for it in d.history.names))
        return after["regs", outputs[0], 0, 4] + undefined(call.type.size - 4)

    def work(s):
        literals, commands, _ = s.field(progress, "remaining")
        return Concat(3 - w.field(s, "overruns"), wide(literals) + wide(commands) + s.field(progress, "bytes")[1])

    def postcondition(s):
        kind, position = Value(s.memory[unfinished]).lanes(4)[0], s.field(progress, "position")
        before, after = (it - ring.base for it in (ring.first_spoilt, ring.spoilt(s)))
        effect = effect_of_run(c, first, position, window.stop, before, after, limit, only_literals == 1, UGE(kind, 2))
        return invariant(s) | {
            "unfinished": Not(formula(Value(s.memory[unfinished]).poison)),
            "effect": Implies(And(ULE(first, window.stop), ULE(ring.base, ring.spoilt(s))), effect),
        }

    def is_filled(s):
        last, len_, overruns = (
            s.lanes("input", 8)[1] - c["MIN_INPUT"],
            s.field(progress, "bytes")[1],
            w.field(s, "overruns"),
        )
        return {
            "padded": ForAll(padded, lambda at: at < padded.stop),
            "last": Or(And(overruns == 0, last == len_ + 8), And(ULE(overruns, 1), ULT(last, len_))),
        }

    cuts = [
        Loop("(progress.position, progress.remaining);", invariant, work),
        Cut("limit = limit.min(position + SP", is_filled),
    ]
    [symbol] = (
        ["asm enter"]
        if arch == "arm64"
        else {it[:-2].strip(' "') for it in w.module.lines if it.endswith('5enter:"') and "func" not in it}
    )
    return w.kernel(
        "run", enter, postcondition, cuts, contracts={symbol: cross}, variables={"padded": lambda: [padded]}
    )


def check_that_none_is_missing():
    """Fields that anyone can set have no part in the invariants, or a type that keeps them up."""
    source, called = (ROOT / "src/highway" / FILE).read_text(), "".join(FUNCTIONS.values())
    for name, signature, body in re.findall(r"pub (?:const )?fn (\w+)(.*?)\{\n(.*?)\n {0,4}\}\n", source, re.S):
        if re.search(r"&mut|-> .*(Self|Command|Distance)", signature, re.S) or "unsafe" in body:
            assert f"{name}(" in called or name in ("in_root", "resolve", "current"), name
    for name, fields in re.findall(r"pub struct (\w+)(.*?)(?:;\n|\n\})", source, re.S):
        is_checked = name in ("Transform", "MetaBlock", "Input", "Progress")
        assert is_checked or set(re.findall(r"pub\W+(\w+)", fields)) <= {"code_lengths", "max_insert"}, name
    assert not re.search(r"^\s*(pub )?mod |^(unsafe )?impl.* for ", source, re.M)


def functions():
    check_that_none_is_missing()
    entries = {
        "symbol_default symbol_new symbol_link": "is_symbol",
        "command_default command_new command_link": "is_command",
    }
    entries["distance_default distance_new from_recent distance_link"] = "is_distance"
    all_ = {name: partial(constructor, name, holds) for names, holds in entries.items() for name in names.split()}
    methods = {"set_literal_tree": [0], "set_literal_trees": [0], "literal_trees": [], "set_command_tree": [64]}
    methods |= {"set_distance_trees": [32], "can_run": [64, 64]}
    all_ |= {name: partial(method, name, bits) for name, bits in methods.items()}
    all_ |= {it.__name__: it for it in [extend, destination, context_parts, for_literal, format_, begin]}
    all_ |= {"run": partial(run, checks_overflow=False), "run/checked": partial(run, checks_overflow=True)}
    for arch in ("x64", "arm64"):
        yield from ((f"{name}/{arch}", partial(it, arch)) for name, it in all_.items())
