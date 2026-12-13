"""What a kernel needs of its caller and what it leaves behind, straight from its proof."""

import re

import z3
from z3 import BitVec, Bool, Not

from .engine import Node, NoProof, Run
from .memory import Struct
from .values import Value, formula, variables


class Boundary:
    """Cells have keys as in `State.cells()`."""

    def __init__(self, kernel):
        run, isa, [enter] = Run(kernel, explores=False), kernel.isa, kernel.entries
        self.kernel, state = kernel, run.blank_state(Node("entry"))
        self.regions = [it for it in run.regions if it not in (run.stack, run.text)]
        ghosts = lambda: [("ghosts", name, 0, len(it)) for name, it in state.ghosts.items()]
        of_regions = ghosts()
        self.precondition = {f"{it.name} is a region": z3.And(it.facts()) for it in self.regions} | enter(state)
        fields = [
            (("memory", region.name, at, it.cell_size), it.is_writable)
            for region in kernel.regions
            for it in (region.fields.values() if isinstance(region, Struct) else ())
            for at in it.cells
        ]
        arguments = [("regs", isa.PARTS[name][0], 0, size) for name, size in kernel.code.inputs.items()]
        self.inputs = {key: state.cell(key) for key in arguments + [it[0] for it in fields] + of_regions}
        results = [("regs", *isa.PARTS[name]) for name in kernel.results]
        self.outputs, state = {}, state.copy()
        for name, (size, _) in isa.REGISTERS.items():
            state.regs[name] = Value.of(BitVec(f"clobbered.{name}", 8 * size), True)
        for key in results + [key for key, is_writable in fields if is_writable] + ghosts():
            name, is_set = f"after.{key[1]}.{key[2]}", key[0] != "memory" or state.cell(key).poison is False
            self.outputs[key] = Value.of(BitVec(name, 8 * key[3]), not is_set and Bool(f"{name}.poison"))
            state.set_cell(key, self.outputs[key])
        self.postcondition = kernel.postcondition(state)

    def instantiated(self, read, witnesses, shared):
        """With what the caller has in the cells and for other symbols. Returns replacements, and the precondition."""
        pairs, equations = list(witnesses), {}
        taken = {str(it[0]) for it in pairs} | shared
        for key, value in self.inputs.items():
            actual, term, name = read(key), value.term, f"{key[1]}+{key[2]}"
            if key[0] == "regs" and len(value) < 8:
                actual, term = actual + Value.of(BitVec(f"above.{key[1]}", 64 - term.size())), term.arg(0)
            if value.poison is False:
                equations[f"{name} is initialized"] = Not(formula(actual.poison))
            if z3.is_const(term) and not z3.is_bv_value(term) and str(term) not in taken:
                pairs.append((term, actual.term))
                taken.add(str(term))
            else:
                equations[name] = term, actual.term
        used = [*map(formula, self.precondition.values()), *(it.term for it in self.inputs.values())]
        if missing := set().union(*map(variables, used)) - taken:
            raise NoProof(f"{self.kernel.name} needs witnesses for {sorted(missing)}")
        put = lambda it: z3.substitute(formula(it), *pairs)
        equations = {name: put(it[0]) == it[1] if isinstance(it, tuple) else it for name, it in equations.items()}
        return pairs, equations | {name: put(it) for name, it in self.precondition.items()}

    def registers(self, call):
        """For the arguments and the results of a call in LLVM IR."""
        isa = self.kernel.isa
        if call.detail.kind != "asm":
            return isa.ARGUMENTS, [isa.PARTS[it][0] for it in self.kernel.results]
        operands = [it for it in call.detail.value[1].split(",") if it[0] != "~"]
        register = lambda it: isa.PARTS[re.sub(r"\W", "", operands[int(it)] if it.isdigit() else it)][0]
        return [[register(it) for it in operands if (it[0] == "=") == is_result] for is_result in (False, True)]

    def cross(self, state, read, witnesses, shared):
        """Returns what is in the cells afterwards."""
        pairs, precondition = self.instantiated(read, witnesses, shared)
        for name, condition in precondition.items():
            state.require(f"precondition of {self.kernel.name}: {name}", condition)
        results = {}
        for key, value in self.outputs.items():
            poison = value.poison is not False and state.fresh("poison", 1) == 1
            results[key] = Value.of(state.fresh(f"{key[1]}.{key[2]}", 8 * len(value)), poison)
            pairs += [(value.term, results[key].term)] + [(value.poison, poison)] * (poison is not False)
        known = {str(it[0]) for it in pairs} | shared
        for condition in map(formula, self.postcondition.values()):
            assert variables(condition) <= known
            state.assume(z3.substitute(condition, *pairs))
        return results
