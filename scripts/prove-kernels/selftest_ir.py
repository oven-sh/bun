#!/usr/bin/env python3
"""Like selftest.py, for LLVM IR."""

import sys

from z3 import And, BitVec, BitVecVal, Not, ULE, ULT

from prove import parallel
from prove_ir import Proof
from prover.engine import NoProof
from prover.ir import difftest
from prover.ir.build import clang_module
from prover.ir.engine import Kernel, Loop
from prover.ir.memory import Cells, ForAll, Hostile, Partial, Region
from prover.ir.mutants import mutants
from prover.ir.parse import Parser
from prover.ir.staged import Stage, World, resized

WRITTEN, INBOUNDS = "invariant: written", "getelementptr inbounds"
OUTLIVES = "the pointer does not outlive what it points to"
DEFECTS = {
    "copies_too_many": ["load is in in"],
    "copies_too_few": [WRITTEN],
    "copies_onto_itself": ["no overlap"],
    "reads_too_far": ["load is in in"],
    "writes_too_far": ["store is in out"],
    "writes_to_input": ["store is in in"],
    "writes_to_a_constant": ["store is in _ZL5steps"],
    "skips_a_byte": [WRITTEN],
    "leaks_slack": [WRITTEN],
    "spoils_output": [WRITTEN],
    "leaks_the_stack": [WRITTEN],
    "leaks_sometimes": [WRITTEN],
    "leaks_late": [WRITTEN],
    "leaks_into_cells": ["cells stays initialized"],
    "branches_on_slack": ["the jump depends on what is defined"],
    "reads_twice": [INBOUNDS, "store is in out"],
    "drifts": [INBOUNDS, "store is above the floor of out", "store is in out"],
    "stalls": ["the variant gets smaller"],
    "spins": ["a loop without a cut"],
    "unrolls_too_far": ["store is in out"],
    "looks_up_too_much": ["invariant: from"],
    "looks_up_too_far": ["load is in _ZL5steps"],
    "overflows": ["add nsw"],
    "shifts_out": ["shl count"],
    "divides_by_zero": ["the division is defined"],
    "counts_zeros_of_zero": ["zeros are counted up to a one"],
    "points_outside": [INBOUNDS],
    "assumes": ["what is assumed holds"],
    "gets_there": ["unreachable"],
    "needs_alignment": ["the address is a multiple of 16"],
    "returns_a_local": [OUTLIVES],
    "stores_a_local": [OUTLIVES],
    "uses_after_scope": ["inner is alive"],
    "breaks_cells": ["invariant: cells"],
    "overwrites": ["the variant gets smaller"],
    "moves_too_few_cells": ["the variant gets smaller"],
    "moves_onto_cells": ["the variant gets smaller"],
    "divides_too_little": ["store is in out"],
    "picks_badly": ["invariant: from"],
    "picks_null": ["c", "the address is a multiple of 8"],
    "goes_on_after_picking": ["invariant: from"],
    "shuffles_slack": [WRITTEN],
    "masks_slack_badly": ["the jump depends on what is defined"],
    "masks_poison": ["no poison comes of it"],
    "breaks_half_a_cell": ["invariant: cells"],
    "sets_cells_oddly": ["invariant: cells", "whole cells of cells are accessed"],
    "stage_put_elsewhere": ["the rest of cells stays"],
    "stage_put_limit": ["the rest of list stays"],
    "stage_put_much": ["postcondition: results"],
    "stage_put_nothing": ["postcondition: cell"],
    "stage_put_and_mix": ["cells may be changed"],
    "stage_use_either_badly": ["postcondition: results"],
    "stage_use_too_far": ["precondition of stage_put: at"],
    "stage_use_high_bits": ["precondition of stage_put: arguments"],
    "stage_use_old_cells": ["postcondition: results"],
    "stage_use_old_count": ["store is in cells"],
    "stage_use_other_cells": ["precondition of stage_put: arguments", "precondition of stage_put: cells"],
}
INSTRUCTIONS = [
    "%r = add nsw i32 %a, 5",
    "%r = lshr <4 x i64> %a, %b",
    "%r = xor <4 x i64> %a, %b",
    "%r = icmp ult ptr %a, %b",
    "%r = getelementptr inbounds nuw [4 x i16], ptr %a, i64 1, i64 %b",
    "%r = call i64 @llvm.smin.i64(i64 %a, i64 %b)",
    "%r = call <16 x i16> @llvm.x86.avx2.psrli.w(<16 x i16> %a, i32 8)",
]


class OuterLoop(Loop):
    def places(self, function):
        return [("while.cond", 0)]


class Lists(World):
    def __init__(self, module):
        super().__init__()
        self.cells = self.parts["cells"] = self.targets["list.cells"] = Cells(0, 64, 4, None)
        self.structs["list"], self.fixed["list.cells"] = (24, 8, module.layout("List")[2]), BitVecVal(0, 32)
        Region("cells", self.cells, align=4)

    def facts(self, a):
        return {"cells": a.list.cells == 0}


class Mix(Stage):
    changes = {"cells": None}

    def pre(self, s, a):
        return {"at": ULT(a.at, 8)}


class Put(Mix):
    changes, sets = {"cells": lambda a: [(4 * resized(a.at, 64), 4)]}, ["list.count"]

    def post(self, s, a, new, result):
        cell = self.world.cells.read(s, 4 * resized(a.at, 6))
        return {"cell": And(Not(cell.poison), cell.term == 7), "count": new.list.count == a.at + 1}


class Use(Mix):
    sets = Put.sets


def staged(module, name):
    world = Lists(module)
    stage = lambda name: {"mix": Mix, "put": Put, "use": Use}[name[6:9]](world, module.function(name))
    parts, enter, *rest = stage(name).specification({})
    contracts = {it: stage(it).call for it in ("stage_mix", "stage_put")}
    return Kernel(name, module.function(name), parts, [enter], *rest, contracts=contracts)


def failures(module, name, variant=lambda s: ~s["from"]):
    in_, out, cells = (
        Hostile(0, BitVec("in_len", 64)),
        Partial(BitVec("start", 64), BitVec("out_len", 64), 0),
        Cells(0, 64, 4),
    )
    Region("in", in_), Region("out", out), Region("cells", cells, align=4)
    small = lambda s: {"cells": ForAll(cells, lambda at: ULT(cells.read(s, at).term, 16))}

    def enter(s):
        s.call(in_, in_.stop, out.region.anchor, out.stop, cells)
        return small(s)

    def invariant(s):
        to = s["to"]
        return small(s) | {
            "from": ULE(s["from"], in_.stop),
            "to": ULE(to, out.stop),
            "written": ForAll(out, lambda at: at < to),
        }

    postcondition = lambda s: {"written": ForAll(out, lambda at: at < s.result.term)}
    cut = OuterLoop("", invariant, variant, within=name)
    try:
        kernel = Kernel(name, module.function(name), [in_, out, cells], [enter], [cut], postcondition)
        kernel.masks_hide = name.startswith("masks")
        proof = Proof(staged(module, name) if name.startswith("stage") else kernel)
        return sorted({it.what.split("%")[-1] for it in proof.run.obligations if proof.decide(it).result != "proved"})
    except NoProof as error:
        return [str(error).partition(" at ")[0]]


def unnoticed_mutants(module, text):
    """Of the semantics of an instruction."""
    original, compute, violates = Parser(module, text).statement(), difftest.Machine.compute, difftest.Machine.violates
    for index, (how, _) in enumerate(mutants(original)):
        difftest.Machine.compute = lambda m, it, values: compute(m, *changed(m, list(mutants(it))[index][1], values))
        if not any(difftest.differences(module, [original], parallel)):
            yield f"`{text}` {how}"
    difftest.Machine.compute, difftest.Machine.violates = compute, lambda *_: False
    if original.flags and not any(difftest.differences(module, [original], parallel)):
        yield f"`{text}` without poison"
    difftest.Machine.violates = violates


def changed(m, it, values):
    return it, [value if a.kind == "local" else m.constant(a) for a, value in zip(it.operands, values)]


def main():
    module = clang_module("x64", "scripts/prove-kernels/selftest_ir.cpp")
    names = [it for it in module.bodies if it[0] != "_"]
    wrong = [
        f"{name}: {found}"
        for name, found in parallel(lambda it: failures(module, it), names)
        if found != DEFECTS.get(name, [])
    ]
    if (found := failures(module, "copies", None)) != ["a loop without a variant"]:
        wrong.append(f"without a variant: {found}")
    for text in INSTRUCTIONS:
        wrong += unnoticed_mutants(module, text)
    print("\n".join(wrong) or "ok")
    sys.exit(bool(wrong))


if __name__ == "__main__":
    main()
