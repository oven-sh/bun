#!/usr/bin/env python3
"""Prints a RUSTC_WRAPPER with which the Brotli decoder checks what the proofs assume. Needs libbrotli."""

import re
import sys
from pathlib import Path

import z3
from z3 import BitVec

from kernels import brotli_commands, brotli_enter, brotli_lengths
from kernels.brotli_machine import FILE
from prover import monitor
from prover.boundary import Boundary
from prover.buffers import Nested, Rows
from prover.build import BUILD, TARGETS, Probe, patched_copy, run, witness_index
from prover.values import Value, concat, formula


def slice_(name, it):
    return {f"{name}.base": f"{it}.as_ptr().addr()", f"{name}.end": f"{it}.as_ptr_range().end.addr()"}


def tell(witnesses, event=None):
    calls = "".join(f"crate::prove_witness({witness_index(a)}, ({b}) as u64);" for a, b in witnesses.items())
    return calls + (f"crate::prove_witness({witness_index('event ' + event)}, 0);" if event else "")


def before(anchor, *arguments):
    return {anchor: tell(*arguments) + anchor}


LENGTHS = dict(zip("r11 r12 r13 r14 r15".split(), "next sums last_length last_mask run".split()))
READER = {"r8": "input.bits", "r9": "input.bit_count"} | {a: f"self.lengths.{b}" for a, b in LENGTHS.items()}
LISTS = {"lists.base": "(&raw const *self).addr()", "FOR_LENGTHS.base": "(&raw const FOR_LENGTHS).addr()"}
LACKING = {"lacking": "(self.lengths.sums >> 48) as usize - self.lengths.next"}
ARGUMENTS = dict(zip(["rdi", "rsi"], LISTS.values())) | {"rax": "start.addr() + last", "r10": "start.addr()"}
MACHINE = (
    dict.fromkeys(["machine.base", "before.rdi.0", "before.x0.0"], "(&raw const *self).addr()")
    | {"format.base": "(&raw const *self.format).addr()", "has_contexts": "self.parts_to_copy.is_none()"}
    | {
        "words.padding": "self.format.words.as_ptr().addr() + { let it = self.format.word_lengths[24] as usize; it / 256 + (24 << it % 256) }"
    }
    | {"window.base": "start.addr()", "window.end": "start.addr() + window.len()", "window.lap": "start.addr() + lap"}
    | {"window.floor": "start.addr() + position", "window.ceiling": "start.addr() + limit + MIN_ROOM + SLACK"}
    | {
        "command root": "self.command_bits - 8",
        "literal root": "self.literal_bits - 8",
        "only literals": "only_literals",
    }
    | slice_("input", "input")
    | slice_("words", "self.format.words")
    | slice_("commands", "self.commands")
    | slice_("distances", "self.distances")
)
IN_HIGHWAY = (
    before("let machine = place.insert(", slice_("dictionary", "of.padded_dictionary"), "begin")
    | before("let exit = enter(self);", MACHINE, "enter")
    | before("(exit, self.last_distance.sub(3)", {"after.rax.0": "exit", "after.x15.0": "exit"}, "leave")
    | before(
        "let (next, length, long_run): (",
        LISTS
        | slice_("input", "input.bytes")
        | LACKING
        | {f"before.{a}.0": b for a, b in (READER | ARGUMENTS).items()},
        "enter lengths",
    )
    | before(
        "input.bytes = &input.bytes[next.addr()",
        {f"after.{a}.0": b for a, b in (READER | {"rax": "length", "rdx": "long_run", "r10": "next.addr()"}).items()},
        "leave lengths",
    )
    | {
        "bytes.set_len(len);": "let old = bytes.len(); bytes.set_len(len);"
        + tell(slice_("stale", "bytes[old..]"), "stale")
    }
)
FOREST = {"forest": "core::any::type_name::<E>().len() - core::any::type_name::<Symbol>().len()"}
SYMBOLS = (
    "for length in 1..16 { for it in code.of_length(length) {"
    + tell({"symbol": "it", "length": "length"}, "symbol")
    + "} }"
)
TREES = {
    "symbols": "tables.codes.symbols.entries().as_ptr().addr()",
    "first tree": "tables.codes.first_literal_tree",
    "literal map": "contexts.map.as_ptr().addr()",
    "mode": "contexts.mode.map_or(0, |it| it as u8)",
    "postfix_bits": "tables.codes.distance_params.postfix_bits",
    "direct": "tables.codes.distance_params.direct_codes",
}
BLOCKS = {
    "command tree": "commands.current()",
    "distance map": "tables.codes.distance_map.of::<4>(distances.current()).as_ptr().addr()",
}
IN_BROTLI = {
    "decoder/huffman.rs": {
        "self.len += 1;": tell(FOREST | {"tree": "self.len", "start": "start"}, "code") + SYMBOLS + "self.len += 1;"
    },
    "decoder/commands.rs": before("self.use_lanes(true);", TREES, "select")
    | before("(machine.set_distance_trees(", BLOCKS),
    "decoder/mod.rs": before("self.ring.swap_bytes(&mut spare.window);", slice_("stale", "spare.window"), "stale"),
}


class Function(monitor.Function):
    def __init__(self, name):
        super().__init__(name, None, None)

    def variable(self, name):
        return f"witnesses[{witness_index(name)}]"

    def expression(self, term):
        name, parts = term.decl().name(), [self(it) for it in term.children()]
        if z3.is_app_of(term, z3.Z3_OP_BASHR):
            return "(int64_t){0} >> ({1} < 64 ? {1} : 63)".format(*parts)
        if not (parts and z3.is_app_of(term, z3.Z3_OP_UNINTERPRETED)):
            return super().expression(term)
        return (
            f"*(uint{term.size()}_t*){parts[0]}" if name.endswith(".at") else f"{name.replace('.', '_')}({parts[-1]})"
        )

    def capture(self, boundary, cells):
        bases = {it.name: it.base for it in boundary.regions}
        for (kind, name, at, size), value in cells.items():
            if kind == "memory":
                self.assign(value.term, f"*(uint{8 * size}_t*){self.value(bases[name] + at)}")

    def require_rows(self, table, start, end, holds):
        bytes_, address = [BitVec(f"byte{it}", 8) for it in range(table.row_size)], BitVec("address", 64)
        self.lines.append(f"for (uint64_t at = {self.value(start)}; at < {self.value(end)}; at += {table.row_size}) {{")
        outside = dict(self.done)
        self.assign(address, "at")
        for index, it in enumerate(bytes_):
            self.assign(it, f"((uint8_t*)at)[{index}]")
        self.require(f"the rows of {table.name}", holds(concat(bytes_), address))
        self.lines.append("}")
        self.done = outside


def crossing(name, kernel, has_postcondition=True):
    boundary, enter, leave = Boundary(kernel), Function(f"enter_{name}"), Function(f"leave_{name}")
    cells = {key: Value.of(BitVec(f"before.{key[1]}.{key[2]}", 8 * key[3])) for key in boundary.inputs}
    pairs, precondition = boundary.instantiated(
        cells.get, [], {*MACHINE, *LISTS, *LACKING, *TREES, *slice_("dictionary", ""), "symbols.witness"}
    )
    enter.capture(boundary, cells)
    leave.capture(boundary, boundary.outputs)
    for what, it in precondition.items():
        enter.require(what, it)
    for what, it in boundary.postcondition.items() if has_postcondition else ():
        leave.require(what, z3.substitute(formula(it), *pairs))
    rows = Function(f"rows_{name}")
    for table in (part for it in boundary.regions for part in (it.parts if isinstance(it, Nested) else [it])):
        if isinstance(table, Rows):
            used = table.size if table.used is None else z3.If(z3.ULT(table.used, table.size), table.used, table.size)
            known = lambda row, at: (
                [] if has_postcondition else zip(*(Value.of(it).lanes(1) for it in (row, table.row(None, at))))
            )
            holds = lambda row, at: z3.And(
                table.invariant(row, at), *(a == b for a, b in known(row, at) if not hasattr(table, "at"))
            )
            rows.require_rows(table, table.base, table.base + used, holds)
    return [enter, leave, rows], lambda it: z3.substitute(it, *pairs), kernel.entries[0].__self__


def functions(arch):
    made, _, data = crossing("machine", brotli_enter.kernel(arch))
    yield from made
    symbols, tree, bits = Function("symbols"), BitVec("some tree", 64), BitVec("some bits", 64)
    symbols.require_rows(data.trees, tree, tree + data.trees.table_size, data.trees.invariant)
    yield symbols
    yield from crossing("lengths", brotli_lengths.kernel())[0]
    made, put, data = crossing("exact", brotli_enter.kernel(arch, brotli_commands.X64, brotli_commands.Arm64), False)
    yield from made
    distance_tree = data.tree_for_distance({"copy": BitVec("context", 64) + 2})
    for name, condition in {
        "literal": data.literal(tree, bits)[2],
        "command": z3.And(data.was("command_tree") == tree, data.command(bits)[2]),
        "distance": z3.And(distance_tree == tree, data.coded_distance(tree, bits)[2]),
        "only_tree": data.tree_for_literal(None, False) == tree,
        "tree_in_context": data.tree_for_literal(z3.BitVecVal(2, 64), True) == tree,
    }.items():
        yield (it := Function(f"is_{name}"))
        it.require(name, put(condition))


def main(arch):
    made, out = list(functions(arch)), BUILD / arch / "brotli-monitor"
    inner = patched_copy(out / "highway", [Probe(FILE, {}, "", IN_HIGHWAY)], [])
    outer = patched_copy(out / "brotli", [Probe(a, {}, "", b) for a, b in IN_BROTLI.items()], [], "src/brotli")
    outer.write_text(outer.read_text().replace('exec "$@"', f'exec {inner} "$@"'))
    lib = out / "brotli/src/lib.rs"
    lib.write_text(lib.read_text().replace("PROBE_", "OTHER_PROBE_"))
    source = Path(__file__).with_suffix(".c").read_text().replace("CONDITIONS", "\n".join(it.text for it in made))
    offsets = brotli_enter.kernel(arch).image.values
    parts = re.sub(r"(?<=\.machine\.)[a-z_]+", lambda it: str(offsets["Machine." + it[0]]), source).split("`")
    parts[1::2] = [
        str(witness_index(it)) if it.startswith("event") else f"witnesses[{witness_index(it)}]" for it in parts[1::2]
    ]
    (out / "monitor.c").write_text("".join(parts))
    flags = [f"--target={TARGETS[arch]}", "-O1", "-w", "-fPIE", "-fno-addrsig", "-S"]
    run("clang", *flags, out / "monitor.c", "-o", out / "highway/src/monitor.s")
    with open(out / "highway/src/lib.rs", "a") as file:
        file.write(
            f'core::arch::global_asm!(include_str!("monitor.s"), options(raw{", att_syntax" * (arch == "x64")}));\n'
        )
    print(outer)


if __name__ == "__main__":
    main(*sys.argv[1:])
