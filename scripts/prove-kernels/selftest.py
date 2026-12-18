#!/usr/bin/env python3
"""The prover has to reject kernels with known defects for the right reason, and the comparison wrong semantics."""

import sys

from z3 import And, BitVec, BitVecs, BitVecVal, Extract, UGE, ULE, ULT

from prover import arm64, difftest, x64
from prover.build import clang_image
from prover.engine import Cut, Kernel, NoProof, Run
from prover.memory import Hostile, Tape
from prover.proved import digest
from prover.solve import prove

EXPECTED = {
    "copies": [],
    "reads_too_far": ["load is in src"],
    "writes_too_far": ["store is in out"],
    "writes_to_input": ["store is in a region"],
    "skips_a_byte": ["invariant: written"],
    "leaks_slack": ["out stays initialized"],
    "leaks_a_register": ["invariant: written", "out stays initialized"],
    "leaks_the_stack": ["invariant: written", "out stays initialized"],
    "leaks_late": ["invariant: written", "out stays initialized"],
    "branches_on_slack": ["the jump depends on what is defined"],
    "reads_once": [],
    "reads_twice": ["load is in out"],
    "drifts": ["load is in out"],
    "stalls": ["the variant gets smaller"],
    "spins": ["a loop without a cut"],
    "clobbers": ["rbx is preserved"],
    "restores": [],
    "writes_below_the_stack": ["store is in stack"],
    "writes_above_the_stack": ["store is in stack"],
    "returns_elsewhere": ["the target is known"],
    "needs_alignment": ["the address is a multiple of 16"],
    "needs_a_feature": ["bmi2 is enabled"],
    "dispatches": [],
    "jumps_astray": ["the target is known"],
}


def failures(image, name, variant=lambda s: -s["rdi"]):
    src, out, code = Hostile("src"), Tape("out"), image.function(name, x64, [8] * 5)
    code.features.add("avx2")

    def enter(s):
        s["rdi"], s["rsi"], s["rdx"], s["rcx"], s["r8"] = src.base, src.end, out.floor, out.end, BitVecVal(0, 64)
        return {}

    def invariant(s):
        return {
            "input": And(ULE(src.base, s["rdi"]), ULE(s["rdi"], src.end)),
            "output": And(ULE(out.floor, s["rdx"]), ULE(s["rdx"], out.end)),
            "written": UGE(s[out], s["rdx"]),
        }

    cuts, postcondition = [Cut(f"{name}_loop", invariant, variant)], lambda s: {"written": UGE(s[out], s["rax"])}
    kernel = Kernel(name, x64, image, code, [src, out], [enter], cuts, postcondition, ["rax"], stack_size=16)
    kernel.jumps["jmp rax"] = [f"{name}_a", f"{name}_b"]
    try:
        return sorted({it.what for it in Run(kernel).obligations if prove(it).result != "proved"})
    except NoProof as error:
        return [str(error).partition(" at ")[0]]


def unnoticed_mutants(isa, codes):
    """Of the semantics of instructions."""
    harness, execute = difftest.build_harness(isa), isa.execute
    for original in (isa.decode(bytes.fromhex(it), 0) for it in codes.split()):
        for index, (how, _) in enumerate(isa.mutants(original)):
            isa.execute = lambda m, it: execute(m, list(isa.mutants(it))[index][1])
            if not difftest.difference(isa, harness, original, 100):
                yield f"`{original.text}` {how}"
    isa.execute = execute


def main():
    image = clang_image("x64", "scripts/prove-kernels/selftest.c")
    wrong = [f"{name}: {found}" for name, it in EXPECTED.items() if (found := failures(image, name)) != it]
    if (found := failures(image, "copies", None)) != ["a loop without a variant"]:
        wrong.append(f"without a variant: {found}")
    wrong += unnoticed_mutants(x64, "4b0304e1 4883c9f8 7c00 7700 410f45448efc c442f0f5ed c5fd7f041f c4e27d000411 c3")
    wrong += unnoticed_mutants(
        arm64, "8c0109ab 40214ffa 0b000054 c825c1ad 447d50b3 5446a16e da22014e 0c001037 c0035fd6"
    )
    a, b = BitVecs("a b", 64)
    unlike = [Extract(7, 0, a), Extract(15, 8, a), a - b, b - a, a + 1, a + 2, a, BitVec("a", 8), ULT(a, b), a < b]
    if len(set(map(digest, unlike))) < len(unlike) or digest(a + b) != digest(b + a):
        wrong.append("digests")
    print("\n".join(wrong) or "ok")
    sys.exit(bool(wrong))


if __name__ == "__main__":
    main()
