"""Turns contracts into C, to check them while a program runs."""

import re
from itertools import combinations
from pathlib import Path

import z3

from .build import BUILD, TARGETS, patched_copy, run, witness_index
from .contract import Contract
from .memory import Table
from .values import formula

OPERATORS = {
    z3.Z3_OP_AND: "&&",
    z3.Z3_OP_OR: "||",
    z3.Z3_OP_EQ: "==",
    z3.Z3_OP_XOR: "!=",
    z3.Z3_OP_ULEQ: "<=",
    z3.Z3_OP_BADD: "+",
    z3.Z3_OP_BMUL: "*",
    z3.Z3_OP_BAND: "&",
    z3.Z3_OP_BOR: "|",
    z3.Z3_OP_BXOR: "^",
    z3.Z3_OP_BUREM_I: "%",
    z3.Z3_OP_BUDIV_I: "/",
}


class Function:
    """Returns the name of a condition that does not hold."""

    def __init__(self, name, isa, variables):
        self.name, self.isa, self.variables, self.lines, self.done = name, isa, variables, [], {}

    def variable(self, name):
        kind, _, rest = name.partition(".")
        if kind == "actual":
            return f"registers[{self.isa.GPRS.index(rest)}]"
        if kind == "witness":
            return f"witnesses[{witness_index(rest)}]"
        return f"variables[{self.variables.setdefault(name, len(self.variables))}]"

    def __call__(self, term):
        if term.get_id() not in self.done:
            assert z3.is_bool(term) or term.size() <= 64
            mask = f" & {(1 << term.size()) - 1}ull" if z3.is_bv(term) else ""
            self.lines.append(f"uint64_t t{term.get_id()} = ({self.expression(term)}){mask};")
            self.done[term.get_id()] = f"t{term.get_id()}"
        return self.done[term.get_id()]

    def expression(self, term):
        kind, parts = term.decl().kind(), [self(it) for it in term.children()]
        signed = lambda at: f"((int64_t)({parts[at]} << {64 - term.arg(at).size()}) >> {64 - term.arg(at).size()})"
        if kind == z3.Z3_OP_UNINTERPRETED:
            return self.variable(term.decl().name())
        if kind in OPERATORS:
            return f" {OPERATORS[kind]} ".join(parts)
        if kind == z3.Z3_OP_CONCAT:
            below = lambda at: sum(it.size() for it in term.children()[at + 1 :])
            return " | ".join(f"{it} << {below(at)}" for at, it in enumerate(parts))
        return {
            z3.Z3_OP_TRUE: lambda: "1",
            z3.Z3_OP_FALSE: lambda: "0",
            z3.Z3_OP_BNUM: lambda: f"{term.as_long()}ull",
            z3.Z3_OP_NOT: lambda: f"!{parts[0]}",
            z3.Z3_OP_BNOT: lambda: f"~{parts[0]}",
            z3.Z3_OP_ITE: lambda: "{} ? {} : {}".format(*parts),
            z3.Z3_OP_SLEQ: lambda: f"{signed(0)} <= {signed(1)}",
            z3.Z3_OP_EXTRACT: lambda: f"{parts[0]} >> {term.params()[1]}",
            z3.Z3_OP_SIGN_EXT: lambda: signed(0),
            z3.Z3_OP_BSHL: lambda: "{1} < 64 ? {0} << {1} : 0".format(*parts),
            z3.Z3_OP_BLSHR: lambda: "{1} < 64 ? {0} >> {1} : 0".format(*parts),
        }[kind]()

    def value(self, term):
        return self(z3.simplify(formula(term)))

    def assign(self, variable, expression):
        self.lines.append(f"{self.variable(str(variable))} = {expression};")

    def require(self, name, condition):
        self.lines.append(f'if (!{self.value(condition)}) return "{name}";')

    def follow(self, way):
        for variable, *source in way.steps:
            if len(source) == 1:
                self.assign(variable, self.value(source[0]))
            else:
                self.assign(variable, f"*(uint{variable.size()}_t*){self.value(source[0].base + source[1])}")
        for name, condition in way.conditions.items():
            self.require(name, condition)

    def require_rows(self, table):
        row, address, outside = z3.BitVec("row", 8 * table.row_size), z3.BitVec("address", 64), dict(self.done)
        at = self.variable("address")
        self.lines.append(
            f"for ({at} = {self.value(table.base)}; {at} < {self.value(table.end)}; {at} += {table.row_size}) {{"
        )
        self.assign(row, f"*(uint{row.size()}_t*){at}")
        self.require(f"the rows of {table.name}", table.invariant(row, address))
        self.lines.append("}")
        self.done = outside

    @property
    def text(self):
        return (
            f"static const char* {self.name}(const uint64_t* registers) {{\n" + "\n".join(self.lines) + "\nreturn 0;\n}"
        )


def functions(index, contract, variables):
    """What is initialized cannot be seen, and counts as all."""
    for number, way in enumerate(contract.entries):
        it = Function(f"enter_{index}_{number}", contract.kernel.isa, variables)
        ends = [(z3.BitVec(f"witness.{tape.name}.initialized", 64), tape.end) for tape in contract.tapes]
        late = [step for step in way.steps if str(step[0]).endswith(".initialized")]
        way.steps = [step for step in way.steps if not str(step[0]).endswith(".initialized")]
        way.steps += [(a, z3.substitute(b, *ends)) for a, b in late]
        way.conditions = {name: a for name, a in way.conditions.items() if not name.endswith(".initialized")}
        it.follow(way)
        for a, b in combinations(contract.regions, 2):
            is_apart = z3.Or(z3.ULE(a.end, b.base), z3.ULE(b.end, a.base), a.size == 0, b.size == 0)
            it.require(f"{a.name} is apart from {b.name}", is_apart if a.is_writable or b.is_writable else True)
        for table in (region for region in contract.regions if isinstance(region, Table)):
            it.require_rows(table)
        yield it
    for number, way in enumerate(contract.exits):
        it = Function(f"leave_{index}_{number}", contract.kernel.isa, variables)
        for tape in contract.tapes:
            it.assign(f"after.{tape.name}", it.value(tape.end))
        it.follow(way)
        yield it


def build(arch, kernels, sites):
    """Returns what `RUSTC_WRAPPER` has to be for `bun_highway` to check its kernels."""
    texts, rows, variables = [], [], {}
    for index, kernel in enumerate({it.name: it for it in kernels}.values()):
        [site] = [at for at, it in enumerate(sites) if it.name == re.sub("<.*", "", kernel.code.name)]
        made = list(functions(index, Contract(kernel, sites[site]), variables))
        made = [it for it in made if sites[site].has_fixed_registers or it.name.startswith("enter")]
        texts += [it.text for it in made]
        ways = [", ".join(it.name for it in made if it.name.startswith(kind)) for kind in ("enter", "leave")]
        rows.append(f'{{ "{kernel.name}", {site}, {kernel.instance}, {{{{ {ways[0]} }}, {{ {ways[1]} }}}} }}')
    out = BUILD / arch / "monitor"
    wrapper = patched_copy(out, [], sites, traps=arch)
    (out / "contracts.h").write_text("\n".join(texts) + f"\n#define KERNELS {', '.join(rows)}\n")
    flags = [f"-DVARIABLES={len(variables)}", f"-DINSTANCE={witness_index('instance')}", f"-I{out}", "-O1", "-fPIE"]
    source = Path(__file__).with_suffix(".c")
    run("clang", f"--target={TARGETS[arch]}", *flags, "-fno-addrsig", "-S", source, "-o", out / "src" / "monitor.s")
    syntax = ", att_syntax" * (arch == "x64")
    with open(out / "src" / "lib.rs", "a") as file:
        file.write(f'core::arch::global_asm!(include_str!("monitor.s"), options(raw{syntax}));\n')
    return wrapper
