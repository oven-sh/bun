"""What is proved about a kernel, as seen by its caller."""

from dataclasses import dataclass

import z3
from z3 import BitVec

from .engine import Node, NoProof, Run
from .memory import Struct, Tape
from .values import Value, formula, variables


@dataclass
class Way:
    """In or out, where `actual.<register>` and `witness.<symbol>` stand for what the caller has."""

    # `(variable, term)`, or `(variable, struct, offset)` for what is in memory. Each only needs those in front of it.
    steps: list
    conditions: dict


def solve(term, value, known):
    """`(variable, term)` that may make them equal."""
    unknown = variables(term) - known
    if len(unknown) != 1:
        return None
    if z3.is_const(term):
        return term, value
    if z3.is_app_of(term, z3.Z3_OP_CONCAT) and z3.is_bv_value(term.arg(1)):
        return solve(term.arg(0), z3.Extract(term.size() - 1, term.arg(1).size(), value), known)
    if z3.is_app_of(term, z3.Z3_OP_EXTRACT) and term.params()[1] == 0:
        return solve(term.arg(0), z3.ZeroExt(term.arg(0).size() - term.size(), value), known)
    if z3.is_app_of(term, z3.Z3_OP_BMUL) and term.arg(0).eq(z3.BitVecVal(-1, term.size())):
        return solve(term.arg(1), -value, known)
    if z3.is_app_of(term, z3.Z3_OP_BADD):
        open_ = [it for it in term.children() if variables(it) & unknown]
        others = [it for it in term.children() if not variables(it) & unknown]
        return solve(open_[0], value - sum(others), known) if len(open_) == 1 else None
    return None


class Contract:
    def __init__(self, kernel, site, has_registers=False, chosen=()):
        self.kernel, self.run = kernel, Run(kernel, explores=False)
        regions = [it for it in self.run.regions if it not in (self.run.stack, self.run.text)]
        self.regions = [part for it in regions for part in getattr(it, "parts", [it])]
        self.tapes = [it for it in self.regions if isinstance(it, Tape)]
        self.symbols = {f"{it.name}.{end}": getattr(it, end) for it in regions for end in ("base", "end")}
        witnessed = [name for it in (site, *site.callers) for name in it.witnesses] + list(chosen)
        self.entries = [self.entry(it, witnessed, has_registers or site.has_fixed_registers) for it in kernel.entries]
        self.exits = list(self.ways_out())

    def instantiate(self, *functions):
        for way in self.entries + self.exits:
            way.conditions = {a: z3.substitute_funs(formula(b), *functions) for a, b in way.conditions.items()}

    def words(self, state, is_wanted):
        """Of structs."""
        for struct in (it for it in self.regions if isinstance(it, Struct)):
            for field in filter(is_wanted, struct.fields.values()):
                size = min(field.cell_size, 8)
                for at in range(field.offset, field.cells.stop, size):
                    yield struct, at, state.memory[struct.name][at : at + size]

    def entry(self, enter, witnessed, has_registers):
        state = self.run.blank_state(Node("entry"))
        conditions = {f"{it.name} is a region": z3.And(it.facts()) for it in self.regions} | enter(state)
        registers = {self.kernel.isa.PARTS[it][0]: size for it, size in self.kernel.code.inputs.items()}
        terms = {name: state.regs[name][:size].term for name, size in registers.items() if has_registers}
        equations = {name: (it, BitVec(f"actual.{name}", it.size())) for name, it in terms.items()}
        words = [it for it in self.words(state, lambda _: True) if it[2].poison is False]
        used = [*map(z3.simplify, conditions.values()), *terms.values(), *(it[2].term for it in words)]
        symbols = {str(it): it for term in used for it in z3.z3util.get_vars(term)} | self.symbols
        witnessed = [*witnessed, *(f"{it.name}.initialized" for it in self.tapes)]
        given = self.witnessed = {name: symbols[name] for name in witnessed if name in symbols}
        given = {name: (it, z3.Extract(it.size() - 1, 0, BitVec(f"witness.{name}", 64))) for name, it in given.items()}
        steps, known, equations = [], set(), given | equations
        while True:
            before = len(steps)
            for term, value in equations.values():
                if solution := solve(z3.simplify(term), value, known):
                    steps.append(solution)
                    known |= variables(solution[0])
            for struct, at, word in words:
                if (name := f"{struct.name}+{at}") not in equations and variables(struct.base) <= known:
                    steps.append((BitVec(f"before.{name}", 8 * len(word)), struct, at))
                    equations[name] = (word.term, steps[-1][0])
            if len(steps) == before:
                break
        if missing := set().union(*map(variables, used)) - known:
            raise NoProof(f"{self.kernel.name} needs witnesses for {sorted(missing)}")
        return Way(steps, {name: a == b for name, (a, b) in equations.items()} | conditions)

    def ways_out(self):
        """`after.<tape>` is up to where it is initialized."""
        state, isa = self.run.blank_state(Node("exit")), self.kernel.isa
        self.kernel.entries[0](state)
        for name in isa.REGISTERS:
            state.regs[name] = Value.of(BitVec(f"actual.{name}", 8 * len(state.regs[name])))
        steps = []
        for struct, at, word in list(self.words(state, lambda it: it.is_writable)):
            steps.append((BitVec(f"after.{struct.name}+{at}", 8 * len(word)), struct, at))
            state.set_cell(("memory", struct.name, at, len(word)), Value.of(steps[-1][0]))
        state.ghosts = {a: b for it in self.tapes for a, b in it.got_to(BitVec(f"after.{it.name}", 64)).items()}
        for case in self.kernel.exits(state):
            shaped = state.copy()
            if case is not True:
                shaped[str(case.arg(0)).removeprefix("actual.")] = case.arg(1)
            yield Way(steps, {"the exit": case} | self.kernel.postcondition(shaped))
