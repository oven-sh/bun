"""The tables that the Brotli decoder builds are those for the prefix codes of RFC 7932 section 3.2."""

import re
from dataclasses import replace
from functools import partial
from itertools import combinations

import z3
from z3 import And, BitVec, BitVecVal, Bool, Extract, If, Implies, LShR, Not, Or, UGT, ULE, ULT

from prover.ir.engine import Cut, Loop, Note
from prover.ir.memory import SIZE_MAX, Pointer, Region, word
from prover.ir.safe import ZERO, Kernel, Loose, Mixed
from prover.values import Value, concat

from . import brotli_enter
from .brotli_commands import LINKS, Codes, follow, is_literal
from .brotli_machine import Entries, ascending, byte, wide
from .brotli_window import module

COMPLETE, LIST = 1 << 16, 1 << 12
WIDER = ["filled", "for symbol in code", "reach.get_mut(rev", "= entry_for(symbol, length);", "next_code += C", "}"]
# What makes entries, the table and the type that they are for, the largest alphabet, and the bits for the root.
TREES = {
    "push_literals": ("trees", "Symbol", 256, [8, 9, 10]),
    "3new": ("trees", "Symbol", 272, [8]),
    "push_command_tree": ("commands", "Command", 704, [8, 9, 10]),
    "push_distance_trees_": ("distances", "Distance", 704, [8]),
    "push_distance_trees0_": ("distances", "Distance", 704, [8]),
}


def reversed_(code):
    return wide(concat([Extract(it, it, code) for it in range(15, -1, -1)]))


class Watched(Loose):
    """Cells of which only some matter: `indices(state)` has them by the names of the ghosts with their values."""

    def __init__(self, name, cell_size, indices, may_write=None):
        super().__init__(-SIZE_MAX, SIZE_MAX, True)
        self.shift, self.indices, self.may_write, self.copies = cell_size.bit_length() - 1, indices, may_write, {}
        Region(name, self)

    def read(self, s, offset, old):
        cell = s.fresh(self.name, 8 << self.shift)
        s.assume(And([Implies(offset == b << self.shift, cell == old[a]) for a, b in self.indices(old).items()]))
        return cell

    def load(self, s, pointer, size, lane_size):
        if size == 1 << self.shift:
            return Value.of(self.read(s, word(pointer.offset), s))
        s.assume(And([Implies(i == j, s[a] == s[b]) for (a, i), (b, j) in combinations(self.indices(s).items(), 2)]))
        block, old = s.fresh("block", 8 * size), s.copy()
        self.copies[block.get_id()] = lambda distance: self.read(s, pointer.offset + distance, old)
        return Value.of(block)

    def store(self, s, pointer, value):
        offset = word(pointer.offset)
        s.require("store is in the tree", And(offset & (1 << self.shift) - 1 == 0, self.may_write(offset, len(value))))
        at = (lambda _: value.term) if len(value) == 1 << self.shift else self.copies[value.term.get_id()]
        for name, index in self.indices(s).items():
            distance = z3.simplify((index << self.shift) - offset)
            s.ghosts[name] = Value.of(If(ULT(distance, len(value)), at(distance), s[name]))


class Code:
    """Any complete one, and any bits to decode. Codes are in the high bits of 16."""

    counts = [BitVecVal(0, 32)] + [z3.ZeroExt(22, BitVec(f"count{it}", 10)) for it in range(1, 16)]
    firsts = [BitVecVal(0, 32)] * 2 + [BitVec(f"first{it}", 32) for it in range(2, 16)] + [BitVecVal(COMPLETE, 32)]
    point = z3.ZeroExt(17, BitVec("point", 15)) << 1
    bits = z3.simplify(reversed_(point))
    is_single, symbol, length, index = (
        Bool("is single"),
        BitVec("symbol", 16),
        BitVec("length", 32),
        BitVec("index", 32),
    )

    def __init__(self):
        self.lists = Watched("lists", 2, lambda s: {"symbol": wide(self.length * LIST + self.index)})

    def of_length(self, s, call, values):
        length = values[1].term.as_long()
        first = Pointer(self.lists.region, 2 * LIST * length, 2 * LIST * length)
        return s.point(first) + s.point(s.moved(first, 2 * wide(self.counts[length]), 2))

    def code(self, length, index):
        return self.firsts[length] + index * (COMPLETE >> length)

    def facts(self, alphabet_size):
        follows = [self.firsts[it + 1] == self.code(it, self.counts[it]) for it in range(1, 16)]
        is_hit = lambda it: And(
            ULT(self.index, self.counts[it]), ULT(self.point - self.code(it, self.index), COMPLETE >> it)
        )
        is_decoded = Or([And(self.length == it, is_hit(it)) for it in range(1, 16)])
        return {
            "size": ULE(sum(self.counts), alphabet_size),
            "code": If(
                self.is_single,
                And(self.length == 0, self.counts[1] == 1, sum(self.counts[2:]) == 0),
                And(*follows, is_decoded),
            ),
        }

    def lemmas(self, _):
        first, is_short = self.firsts, lambda it: ULT(self.length, it)
        facts = {f"order {it}": ULE(first[it], first[it + 1]) for it in range(1, 16)}
        facts |= {f"whole {it}": first[it] & (COMPLETE >> it - 1) - 1 == 0 for it in range(2, 16)}
        facts |= {f"at most {it}": ULE(first[it], COMPLETE) for it in range(15, 1, -1)}
        facts |= {f"before {it}": is_short(it) == ULT(self.point, first[it]) for it in range(2, 16)}
        return {name: Or(self.is_single, it) for name, it in facts.items()}


def push(arch, maker, root_bits):
    (table, type_, alphabet_size, _), m, code = TREES[maker], module(arch), Code()
    size, fields = 4 if table == "trees" else 8, m.layout(f"Forest<bun_highway::brotli_decoder::{type_}>")[2]
    fields["entries"], fields["entries.len"] = ((fields["entries"][0] + it, 8) for it in (8, 16))
    tracked = {it: fields[it][0] for it in ("entries", "entries.len", "used", "len")}
    forest = Mixed(Value([ZERO] * 80), True, set(range(80)) - {a + b for a in tracked.values() for b in range(8)})
    field = lambda s, name: Value(s.memory[forest][tracked[name] : tracked[name] + 8]).term
    used, trees, entry, root = BitVec("used", 64), BitVec("trees", 64), BitVec("entry", 8 * size), 1 << root_bits
    start, low = (used, BitVecVal(root, 64)) if table == "trees" else (trees << root_bits, used - (trees << root_bits))
    in_root = {f"root{it}": code.bits & (1 << it) - 1 for it in (4, 6, *range(8, root_bits + 1))}
    may_write = lambda at, count: Or(ULE(at, size * root - count), ascending(size * low, at, SIZE_MAX))
    tree = Watched("tree", size, lambda s: in_root | {"behind": s["slot"]}, may_write)
    is_full, _ = Bool("the memory is full"), Region("forest", forest)

    def set_field(s, name, value):
        s.content(forest, to_change=True)[tracked[name] : tracked[name] + 8] = value.bytes

    def enter(s):
        s.ghosts |= {it: Value.of(BitVec(it, 8 * size)) for it in (*in_root, "behind")}
        s.ghosts |= {"slot": Value.of(word(-1)), "more": Value.zero(8), "symbol": Value.of(code.symbol)}
        set_field(s, "entries", s.point(Pointer(tree.region, -size * start, 0)))
        for name, it in {"entries.len": BitVec("entries.len", 64), "used": used, "len": trees}.items():
            set_field(s, name, Value.of(it))
        s.call(
            forest,
            BitVec("code", 64),
            BitVecVal(root - 1, 32),
            *(BitVec(it.value, 64) for it in function.parameters[3:]),
        )
        is_reserved = And(ULT(trees, 1 << 10), ULT(used, 1 << 23), ULE(start + root, start + low), ULE(start, used))
        return code.facts(alphabet_size) | {"reserved": is_reserved, "an entry": Not(LINKS[table](entry)[0])}

    def entry_for(s, call, values):
        is_wanted = And(values[1].term == z3.ZeroExt(16, code.symbol), values[2].term == code.length)
        return Value.of(If(is_wanted, entry, s.fresh("entry", 8 * size)))

    def reserve(s, call, values):
        return Value.of(If(is_full, s.fresh("result", 8), 0))

    def extend_to(s, call, values):
        result = reserve(s, call, values)
        set_field(s, "entries.len", Value.of(If(result.term == 0, values[1].term, field(s, "entries.len"))))
        return result

    def note_start(s, call, values):
        s.require("the start is noted", wide(values[1].term) == start)
        return s.run.skip(s, call, values)

    def length_for(s, iterator):
        return s.pointer(s.lanes(iterator, 8)[1]).start // (2 * LIST)

    def passed(s, iterator):
        return word(s.pointer(s.lanes(iterator, 8)[0]).offset) - 2 * LIST * length_for(s, iterator)

    def over_symbols(at, iterator, invariant, within, shift=0):
        def both(s):
            length, index = length_for(s, iterator), LShR(passed(s, iterator), 1)
            next_code = code.code(length, Extract(31, 0, index))
            return {
                "index": And(passed(s, iterator) & 1 == 0, ULE(index, wide(code.counts[length]))),
                "next": s["next_code"] == If(code.is_single, COMPLETE, LShR(next_code, shift)),
            } | invariant(s, length, index)

        return Loop(at, both, lambda s: ~passed(s, iterator), within=within)

    def over_lengths(at, iterator, lengths, invariant):
        def for_each(s):
            facts = [(case, invariant(s, it)) for it, case in zip(lengths, cases(s))]
            facts = {name: And([Implies(case, it[name]) for case, it in facts]) for name in facts[0][1]}
            next_code = [Implies(case, s["next_code"] == code.firsts[it]) for it, case in zip(lengths, cases(s))]
            return {"next": If(code.is_single, s["next_code"] == COMPLETE, And(next_code))} | facts

        cases = lambda s: [s.value(iterator)[:8].term == it | lengths[-1] - 1 << 32 for it in lengths]
        return Loop(
            at, for_each, lambda s: ~s.lanes(iterator, 4)[0], cases, {iterator: range(0, 8, 8)}, keeps_cases=True
        )

    def borrowed(cut, slice_, len_):
        def invariant(s):
            is_tree = And(word(s.pointer(s[f"{slice_}.0"]).offset) == 0, s[f"{slice_}.1"] == len_)
            return {"borrowed": is_tree, "exists": ULE(start + len_, field(s, "entries.len"))} | cut.invariant(s)

        return replace(cut, invariant=invariant, forget=cut.forget | {f"{slice_}.0": 8, f"{slice_}.1": 8})

    def has_short(s, bits, shift=0):
        return {"root": Implies(ULT(code.point, s["next_code"] << shift), s[f"root{bits}"] == entry)}

    def has_tables(s, length, index, is_open=None):
        """With so many codes of that length."""
        table_, end, slot, more, first, done = (
            s[it] for it in ("table", "table_end", "slot", "more", f"root{root_bits}", "next_code")
        )
        rest, level = (COMPLETE >> root_bits) - 1, min(length, 15) - root_bits
        is_open = is_open or done & rest != 0
        opened, is_long = If(is_open, (done | rest) + 1, done), UGT(code.length, root_bits)
        is_link, behind, fits = follow(table, first, word(root_bits), code.bits, wide(code.length))
        lasts = lambda it: And(ULT(code.firsts[root_bits + it], opened), ULE(opened, code.firsts[root_bits + it + 1]))
        sizes = [And(more == it, end == table_ + (1 << it), lasts(it)) for it in range(level, 16 - root_bits)]
        is_current, slot_now = And(is_open, code.point | rest == done | rest), table_ + (
            LShR(code.bits, root_bits) & (1 << more) - 1
        )
        taken = If(is_open, table_ + wide(LShR(done & rest, 16 - root_bits - level)), end) - low
        return {
            "end": ascending(low, end, s["%tree.1"]),
            "table": Implies(is_open, And(ascending(low, table_, end), Or(sizes))),
            "excess": ULE(
                taken, wide(sum(code.counts[root_bits + 1 : length], code.counts[0])) + index + (1 << level) - level - 1
            ),
            "short": Or(is_long, first == entry),
            "slot": Implies(
                And(is_long, ULT(code.point, opened)),
                If(is_current, slot == slot_now, ULT(slot, If(is_open, table_, end))),
            ),
            "link": Implies(
                And(is_long, ULT(code.point, opened)), And(ULE(low, slot), is_link, fits, slot == root + behind)
            ),
            "long": Implies(And(is_long, ULT(code.point, done)), s["behind"] == entry),
        }

    def in_table(s):
        return has_tables(s, s["length"].as_long(), LShR(passed(s, "symbols"), 1) - 1, True)

    def while_filling(s):
        at, first, is_hit = (
            s["at"],
            s["table"] + s["in_table"],
            ULT(code.point - s["next_code"], COMPLETE >> s["length"].as_long()),
        )
        return {
            "at": And(ULE(first, at), ULT(at, s["table_end"]), (at - first) & s["step"] - 1 == 0),
            "filled": Implies(And(is_hit, ULT(s["slot"], at)), s["behind"] == entry),
        } | in_table(s)

    def opens(s):
        is_hit, more = ULT(code.point - s["next_code"], COMPLETE >> root_bits), wide(s["bits"])
        slot = s["table"] + (LShR(code.bits, root_bits) & (1 << more) - 1)
        return {
            "more": more,
            "slot": If(is_hit, slot, s["slot"]),
            "behind": If(is_hit, s.fresh("old", 8 * size), s["behind"]),
        }

    def postcondition(s):
        first, slot = s[f"root{root_bits}"], s["slot"]
        is_link, index, fits = follow(table, first, word(root_bits), code.bits, wide(code.length))
        is_used = And(ULT(start + slot, field(s, "used")), ULT(start + slot, field(s, "entries.len")))
        facts = {
            "fits": And(fits, ULE(start + root, field(s, "entries.len")), ULE(start + low, field(s, "used"))),
            "entry": If(is_link, And(slot == root + index, s["behind"] == entry, is_used), first == entry),
            "one more": field(s, "len") == trees + 1,
        }
        return {name: Implies(s.result.term == 0, it) for name, it in facts.items()} | {
            "done": Or(s.result.term == 0, is_full)
        }

    longer = over_lengths("for length in root_bits", "iter9", range(root_bits + 1, 17), partial(has_tables, index=0))
    cuts = [
        Note("let (mut start, root_bits)", lemmas=code.lemmas),
        borrowed(Cut("let narrow = reach"), "%reach", 1536 if table == "trees" else root),
        over_symbols(
            "for symbol in", "iter", lambda s, length, _: has_short(s, max(4, length + length % 2), 8), "{closure", 8
        ),
        over_lengths("for length in Root", "iter", range(9, root_bits + 2), lambda s, length: has_short(s, length - 1)),
        *[over_symbols("for symbol in", "iter6", lambda s, length, _: has_short(s, length), "push_here")]
        * (root_bits > 8),
        borrowed(longer, "%tree", low + wide(sum(code.counts[root_bits + 1 :])) + 120),
        over_symbols("while let Some(symbol)", "symbols", has_tables, "push_here"),
        Note("let slot = tree.get_mut(", note=opens),
        Cut("let entry = entry_for(", in_table),
        Loop("*tree.get_mut(at)", while_filling, lambda s: ~s["at"]),
    ]
    named = lambda pattern: [it for it in m.bodies if re.search(pattern, it)]
    contracts = {
        "^_RNvM.*9of_length": code.of_length,
        "^_RNvM.*11only_symbol": lambda *_: Value.of(
            concat([If(code.is_single, BitVecVal(1, 32), 0), code.symbol, BitVecVal(0, 16)])
        ),
        f"^_RNC.*{maker}0B._$|^_RNvY.*Symbol3new.*4call": entry_for,
        "9extend_to": extend_to,
        "SymbolE11try_reserve": reserve,
        "huffman7reverse": lambda s, call, values: Value.of(reversed_(values[0].term)),
        "VecmE8push_mut": note_start,
    }
    [function] = map(m.function, named(f"^_RINvMNtNt.*9push_here.*{maker}"))
    contracts = {name: it for pattern, it in contracts.items() for name in named(pattern)}
    options = dict(
        contracts=contracts, tables="REVERSED|HANDLERS|alloc_|anon", covers_lines=True, dead=WIDER * (root_bits == 8)
    )
    return Kernel(maker, function, [forest, tree, code.lists], [enter], cuts, postcondition, **options)


ITEMS = """
fn prove_command(a: &mut Forest<machine::Command>, b: &SymbolLists) { let _ = push_command_tree(a, b, Root::Bits8); }
fn prove_distance(a: &mut Forest<machine::Distance>, b: &SymbolLists, c: u32, d: u32, e: bool) -> u32 {
    let params = DistanceParams::new(c, d, e);
    let _ = push_distance_tree(a, b, &params);
    params.alphabet.size
}
fn prove_literal(a: &mut Forest<Symbol>, b: &SymbolLists, c: u32, d: u8) -> u16 {
    let parts = ContextMode::from_bits(c).parts();
    let _ = a.push_literals(b, Root::Bits8, parts);
    u16::from_be_bytes(parts.of(d))
}
fn prove_context(a: u32, b: u8, c: u8) -> bool {
    let (mode, sum) = (ContextMode::from_bits(a), |[a, _]: [u8; 2], [_, b]: [u8; 2]| usize::from(a + b));
    let sum = sum(mode.parts().of(b), mode.parts().of(c));
    sum < 80 && crate::context::context_of_sum(sum) == mode.lut().context(b, c)
}
""".replace("fn ", "#[unsafe(no_mangle)] fn ")
ONE_ENTRY = "|| { self.entries[0] = entry_for(self.used as u32, self.len as u32); Ok(()) }"


def makes_entry(arch, kind):
    """For any symbol and length."""
    m, code = (
        module(arch, "decoder/huffman.rs", ("|| self.push_here(code, root, entry_for)", ONE_ENTRY), items=ITEMS),
        Code(),
    )
    fields, spec = m.layout("Forest<bun_highway::brotli_decoder::Symbol>")[2], Codes()
    Entries.__init__(spec, brotli_enter.image_for(arch))
    forest, size = Mixed(Value([ZERO] * 80), True, set()), 4 if kind == "literal" else 8
    first, symbol, length = (
        Watched("entries", size, lambda s: {"entry": word(0)}, lambda *_: True),
        wide(code.symbol),
        wide(code.length),
    )
    postfix_bits, direct = z3.ZeroExt(30, BitVec("postfix_bits", 2)), z3.ZeroExt(28, BitVec("direct", 4))
    parameters = [postfix_bits, direct << postfix_bits]
    Region("forest", forest)

    def enter(s):
        s.ghosts["entry"] = Value.zero(size)
        entries = Value.of(word(1)) + s.point(Pointer(first.region, 0, 0)) + Value.of(word(1))
        for name, value in {"entries": entries, "used": Value.of(symbol), "len": Value.of(length)}.items():
            s.content(forest, to_change=True)[fields[name][0] : sum(fields[name])] = value.bytes
        more = {
            "distance": [*parameters, z3.ZeroExt(7, BitVec("is_large", 1))],
            "literal": [BitVec("mode", 32), byte(symbol, 0)],
        }
        s.call(forest, BitVec("code", 64), *more.get(kind, []))
        return code.facts(256) | {"mode": ULT(s["c"], 4)} if kind == "literal" else {"length": ULT(length, 16)}

    def postcondition(s):
        entry = s["entry"]
        if kind == "command":
            return {
                "entry": Implies(
                    ULT(symbol, 704), And(entry == spec.command_entry(symbol, length), Not(LINKS["commands"](entry)[0]))
                )
            }
        if kind == "literal":
            is_right = And(is_literal(entry, symbol, length), Extract(31, 16, entry) == s.result.term)
            return {"entry": Implies(ULT(symbol, 256), And(is_right, Not(LINKS["trees"](entry)[0])))}
        facts = {
            "entry": entry == spec.distance_entry(symbol, length, *map(wide, parameters)),
            "allowed": And(spec.is_allowed(symbol, *map(wide, parameters)), Not(LINKS["distances"](entry)[0])),
        }
        return {a: Implies(ULT(symbol, wide(s.result.term)), b) for a, b in facts.items()} | {
            "size": ULE(s.result.term, 704)
        }

    contracts = {it: code.of_length for it in m.bodies if re.search("^_RNvM.*9of_length", it)}
    cuts = [Cut("let parts =", cases=lambda s: [s["c"] == it for it in range(4)], lemmas=code.lemmas)] * (
        kind == "literal"
    )
    options = dict(contracts=contracts, tables="^(?!.*CACHE)", skipped="cache.rs:", covers_lines=True)
    return Kernel(
        kind, m.function(f"prove_{kind}"), [forest, first, code.lists], [enter], cuts, postcondition, **options
    )


def computes(arch, pattern, result, items=ITEMS, **cases):
    m = module(arch, items=items)
    [function] = [m.function(it) for it in m.bodies if re.search(pattern, it)]
    arguments = [
        BitVecVal(cases[it.value], 32) if it.value in cases else BitVec(it.value, it.type.bits)
        for it in function.parameters
    ]
    postcondition = lambda s: {"result": result(s.result.term, *arguments)}
    return Kernel(
        pattern,
        function,
        [],
        [lambda s: s.call(*arguments) or {}],
        [],
        postcondition,
        tables="",
        dead=["=>"],
        covers_lines=True,
    )


def is_symbol(entry, value, length):
    return Implies(And(ULT(value, 1 << 10), ULT(length, 16)), entry == value << 6 | length)


def functions():
    for arch in ("x64", "arm64"):
        yield f"reverse/{arch}", partial(computes, arch, "huffman7reverse", lambda result, it: result == reversed_(it))
        yield f"symbol/{arch}", partial(computes, arch, "^_RNvM.*6Symbol3new", is_symbol)
        for it in range(4):
            yield f"context/{it}/{arch}", partial(
                computes, arch, "^prove_context", lambda result, *_: result == 1, a=it
            )
        yield from ((f"{it}/{arch}", partial(makes_entry, arch, it)) for it in ("command", "distance", "literal"))
        for maker, (*_, roots) in TREES.items():
            yield from ((f"{maker}/{it}/{arch}", partial(push, arch, maker, it)) for it in roots)
