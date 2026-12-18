"""The same as `brotli_wrappers.py` for `SymbolLists`."""

from functools import partial

from z3 import And, BitVec, Bool, Extract, If, Implies, LShR, Not, Or, ULE, ULT, substitute

from prover.ir.engine import Cut, Loop, source
from prover.ir.memory import Bytes, Hostile, Region, Struct
from prover.ir.semantics import undefined
from prover.values import Value, formula

from . import brotli_lengths
from .brotli_machine import ascending, wide
from .brotli_wrappers import World, as_pointer, numbers, rows_fit, set_bytes

DEAD = ["try_new_uninit().ok()?", "numbers.get(first..)?", ".get_mut(at..at + count)?", "write(Self::SHORT_RUN)"]


class Symbols(Hostile):
    """As a `Sink`. Only the witness is taken for uninitialized, which is enough as it may be anywhere."""

    def __init__(self, start, size, sink):
        super().__init__(start, start + size, True, name=sink.name)
        self.sink = sink

    def load(self, state, pointer, size, lane_size):
        address, is_set = self.region.anchor + pointer.offset, state.ghosts[self.sink.name].term != 0
        poisons = [And(address + it == self.sink.witness, Not(is_set)) for it in range(size)]
        return super().load(state, pointer, size, lane_size).poisoned(poisons)

    def store(self, state, pointer, value):
        self.fill(state, pointer.offset, len(value), lambda _: Not(formula(value.poison)))

    def fill(self, state, offset, size, is_clean, source=None):
        super().fill(state, offset, size, is_clean)
        is_hit = ULT(self.sink.witness - (self.region.anchor + offset), size)
        state.ghosts[self.sink.name] = Value.of(If(is_hit, 1, state.ghosts[self.sink.name].term))


class Lists(World):
    def __init__(self, arch, is_new=False):
        super().__init__(arch, True, brotli_lengths.kernel)
        d, (size, align, self.fields) = self.data, self.layout("SymbolLists")
        rows = Value.join(numbers(f"code{it}.", 6, 1) + undefined(2) for it in range(32))
        lengths = Value(Struct("lengths", self.layout("Lengths")).initial)
        known = {"code_lengths": rows, "ends": numbers("end", 32, 2), "lengths": lengths}
        symbols = Symbols(*self.fields["symbols"], d.symbols)
        self.known = [Bytes(self.fields[name][0], it, name != "code_lengths", name) for name, it in known.items()]
        self.known = [Bytes(0, undefined(symbols.start), True)] if is_new else self.known
        padding = Bytes(symbols.stop, undefined(size - symbols.stop))
        self.lists = self.place(d.lists, *self.known, symbols, padding, align=align)
        size, align, fields = self.layout("ForLengths")
        at = fields["numbers"][0]
        self.for_lengths = self.place(
            d.for_lengths, Bytes(0, d.for_lengths.initial[:at]), Hostile(at, size), align=align
        )

    def value(self, s, name):
        at, size = self.fields[name]
        return Value([byte for it in self.known for byte in s.memory[it]])[at : at + size]

    def lengths(self, value):
        return {name: value[at : at + size].term for name, (at, size) in self.layout("Lengths")[2].items()}

    def invariant(self, s, lengths=None, pending=0):
        world = self

        class View:
            def __getitem__(self, region):
                return s.ghosts[region.name].term

            def field(self, struct, name):
                return world.value(s, name).lanes(2)

        return self.data.invariant(View(), *self.lengths(lengths or self.value(s, "lengths")).values(), pending)

    def is_complete(self, s):
        """If the result says so."""
        c, sums = self.data.constants, self.lengths(self.value(s, "lengths"))["sums"]
        is_full = And(ULE(LShR(sums, 48), c["FULL_ALPHABET"]), Extract(31, 0, sums) == c["SPACE"])
        return {"complete": Implies(s.result.term == 1, is_full)}

    def has_code(self, s):
        return {"code": rows_fit(self.data.code_lengths, self.value(s, "code_lengths"))}

    def kernel(self, name, enter, postcondition, cuts=(), **options):
        def with_witness(s):
            self.data.symbols.enter(s)
            return enter(s)

        options |= {"globals": {"FOR_LENGTHS": self.for_lengths.region}, "dead": DEAD}
        return super().kernel(name, with_witness, postcondition, cuts, **options)


def code_length(arch):
    w = Lists(arch)
    enter = lambda s: s.call(BitVec("symbol", 8), BitVec("length", 8)) or {}
    return w.kernel("code_length", enter, lambda s: {"row": rows_fit(w.data.code_lengths, s.result)}, may_panic=True)


def new_lists(arch):
    w = Lists(arch, is_new=True)
    [allocate] = [it for it in w.module.bodies if "SymbolListsE17try_new_uninit_in" in it]
    is_refused = Bool("refused")

    def postcondition(s):
        facts = w.invariant(s) | w.has_code(s) | {"initialized": Not(formula(w.value(s, "ends").poison))}
        return {name: Or(s.result.term == 0, it) for name, it in facts.items()}

    enter = lambda s: s.call() or {"no alphabet": w.data.lacking == w.data.constants["FULL_ALPHABET"]}
    contracts = {allocate: lambda *_: Value.of(If(is_refused, 0, w.data.lists.base))}
    return w.kernel("new_lists", enter, postcondition, contracts=contracts)


def method(name, cuts, arch):
    w = Lists(arch)

    def enter(s):
        s.call(w.lists, *(BitVec(it.value, it.type.bits) for it in s.run.kernel.function.parameters[1:]))
        return w.invariant(s) | w.has_code(s)

    def postcondition(s):
        facts, c = w.invariant(s), w.data.constants
        if name in ("clear", "set"):
            size = wide(BitVec("b", 32)) * (name == "clear")
            lacking = c["FULL_ALPHABET"] - If(ULT(size, c["MAX_SYMBOLS"]), size, c["MAX_SYMBOLS"])
            facts["alphabet"] = substitute(facts["alphabet"], (w.data.lacking, lacking))
        return facts | (w.is_complete(s) if name == "push_length" else {})

    uses = lambda s, call, values: s.require("defined", Not(formula(s.load(values[0], 4, 4).poison)))
    return w.kernel(name, enter, postcondition, cuts(w), contracts={"asm prove_of_length": uses})


def by_length(w, at="let (length, first) =", length="length", count="count", lengths=None, more=lambda s: {}):
    def invariant(s):
        value = s.value(lengths) if lengths else w.value(s, "lengths")
        fits = And(ascending(1, s[count], 5000), w.data.is_open(w.lengths(value)["sums"]))
        return {"count": fits} | w.invariant(s, value, wide(s[count])) | more(s)

    return [Cut(at, invariant, None, lambda s: [s[length] == it for it in range(16)], {length: 8, count: 4})]


def iterating(w):
    def invariant(s):
        next_, end = s.lanes("iter", 8)
        is_set = w.data.symbols.is_initialized({w.data.symbols: s.ghosts["symbols"].term}, next_, end)
        return {"rest": And(ascending(w.data.symbols.base, next_, end), (end - next_) & 1 == 0, is_set)}

    return [Loop("fn prove_of_length", invariant, lambda s: ~s.lanes("iter", 8)[0])]


def read_lengths(arch):
    w = Lists(arch)
    d, layout = w.data, w.layout("Input")
    src, input_ = Region("src", Hostile(0, BitVec("src.len", 64))).parts[0], Struct("input", layout, {"bytes": 8}, True)
    w.parts += [src, input_]
    left = lambda lengths: ~LShR(w.lengths(lengths)["sums"], 48)

    def is_rest(s, bytes_, len_):
        return {"input": And(s.offset(bytes_, src) == src.stop - len_, ULE(len_, src.stop))}

    def enter(s):
        set_bytes(s, input_, src)
        s.call(w.lists, input_)
        return w.invariant(s) | w.has_code(s)

    def invariant(s):
        return w.invariant(s) | is_rest(s, *s.field(input_, "bytes"))

    def postcondition(s):
        return invariant(s) | w.is_complete(s)

    def before_long_run(s):
        [before, *_] = s.variants.values()
        return is_rest(s, *s.field(input_, "bytes")) | {"grows": ULE(left(w.value(s, "lengths")), before)}

    def portable(s):
        lengths, at = s.value("lengths"), layout[2]["bytes"][0]
        return (
            w.invariant(s, lengths)
            | is_rest(s, *s.value("rest")[at : at + 16].lanes(8))
            | {
                "space": d.has_space(w.lengths(lengths)["sums"]),
                "grows": ULE(left(lengths), left(w.value(s, "lengths"))),
            }
        )

    def word(s):
        has_begun = ULT(left(s.value("lengths")), left(w.value(s, "lengths")))
        return portable(s) | {"begun": Or(has_begun, ULE(8, s.lanes("rest", 8)[layout[2]["bytes"][0] // 8 + 1]))}

    def step(s):
        (done, end), before = s.lanes("iter", 4), list(s.variants.values())[1]
        bit_count = s.lanes("rest", 4)[layout[2]["bit_count"][0] // 4]
        return portable(s) | {
            "steps": And(end == 7, ULE(done, 7), ULE(56 - 8 * done, bit_count)),
            "progress": ULE(left(s.value("lengths")) + wide(done), before),
        }

    def cross(s, call, arguments):
        (inputs, outputs), (bytes_, len_) = w.boundary.registers(call), s.field(input_, "bytes")
        given = dict(zip(inputs, arguments))
        s.span(Value.of(bytes_), len_, False)
        s.require("the processor is checked", w.has_features)
        ends = w.known[1]

        def read(key):
            kind, name, at, size = key
            return Value(s.memory[ends][at - ends.start :][:size]) if kind == "memory" else (given | s.ghosts)[name]

        witnesses = [(d.input.base, bytes_), (d.input.end, bytes_ + len_)]
        after = w.boundary.cross(s, read, witnesses, {"lists.base", "FOR_LENGTHS.base", "symbols.witness", "lacking"})
        results = undefined(call.type.size)
        for (kind, name, at, size), value in after.items():
            if kind == "memory":
                s.content(ends, to_change=True)[at - ends.start : at - ends.start + size] = value.bytes
            elif kind == "ghosts":
                s.ghosts[name] = value
            else:
                at, type_ = call.type.member(outputs.index(name))
                value = s.point(as_pointer(s, value.term, src)) if type_.kind == "ptr" else value
                assert type_.size == size
                results.bytes[at : at + size] = value.bytes
        return results

    [function] = [w.module.function(it) for it in w.module.bodies if it.endswith("15read_short_runs")]
    code = [it for block in function.blocks.values() for it in block if "lengths.decode(" in source(function, it)]
    decoded = [f"%{it.result}" for it in code if it.opcode == "extractvalue"]
    cuts = [
        Loop("while self.lengths.sums & FOR_LENGTHS.full == 0", invariant, lambda s: left(w.value(s, "lengths"))),
        Loop("'all: while let", word, lambda s: left(s.value("lengths"))),
        Loop("for _ in 0..7", step, lambda s: ~s.lanes("iter", 4)[0]),
        *by_length(w, more=before_long_run),
        *by_length(w, "let added = u64::from(count) *", *decoded, "lengths"),
    ]
    return w.kernel("read_lengths", enter, postcondition, cuts, contracts={"asm read_short_runs": cross})


def functions():
    methods = "clear set of_length percent_beyond usual_length only_symbol bits_for_length push_length".split()
    all_ = {
        it: partial(method, it, {"of_length": iterating, "push_length": by_length}.get(it, lambda _: []))
        for it in methods
    }
    all_ |= {it.__name__: it for it in [code_length, new_lists, read_lengths]}
    for arch in ("x64", "arm64"):
        yield from ((f"{name}/{arch}", partial(it, arch)) for name, it in all_.items())
