"""Runs whole functions on numbers, and compares what they leave in memory with what the compiled code leaves."""

import subprocess
import sys
from functools import cache

from z3 import BitVecVal

from ..build import ROOT, TARGETS, run
from ..values import Value
from .build import CLANG_FLAGS, CPUS
from .difftest import EMULATORS
from .engine import Run
from .memory import Bytes, Region
from .state import REPLAYED_AT

sys.set_int_max_str_digits(0)
DRIVER = """
#include <stdio.h>
extern "C" void %s(char*);
alignas(64) static char memory[%d];
int main() { fread(memory, sizeof memory, 1, stdin), %s(memory), fwrite(memory, sizeof memory, 1, stdout); }"""


def compiled(kernel, size):
    first, name = kernel.modules[0], kernel.function.name
    driver, program = first.path.with_suffix(".replay.cpp"), first.path.with_suffix(".replay")
    driver.write_text(DRIVER % (name, size, name))
    sources = [driver, *(it.path for it in kernel.modules), *ROOT.glob("vendor/highway/hwy/[at][ba]*[ts].cc")]
    sources = [it for it in sources if "_test" not in it.name]
    link = ["-ffunction-sections", "-static", "-fuse-ld=lld", "-Wl,--gc-sections,--unresolved-symbols=ignore-all"]
    run(
        "clang++",
        f"--target={TARGETS[first.target]}",
        CPUS[first.target][0],
        *CLANG_FLAGS,
        *link,
        *sources,
        "-o",
        program,
    )
    return [*EMULATORS[first.target], program]


def difference(kernel, program, data):
    """The function of `kernel` takes a pointer to `data`. Also returns the blocks that were run."""
    numbers = [Value.of(BitVecVal(it, 8)) for it in range(256)]
    memory, found = Bytes(0, Value.join(numbers[it] for it in data), True), []
    kernel.parts, kernel.is_replay = Region("memory", memory, align=64).parts, True
    kernel.entries = [lambda s: s.call(memory) or {"somewhere": memory.region.anchor == REPLAYED_AT}]
    kernel.postcondition = lambda s: found.append(s.memory[memory]) or {}
    kernel.contracts["llvm.is.constant"] = lambda *_: Value.zero(1)
    seen = {(function.name, label) for path in Run(kernel).paths for function, label in path.seen}
    expected = subprocess.run(program, input=data, capture_output=True, check=True).stdout
    number = cache(lambda term: term.as_long())
    [ours] = [bytes(number(term) >> 8 * index & 255 for term, index, _ in it) for it in found]
    wrong = [at for at, (a, b) in enumerate(zip(ours, expected, strict=True)) if a != b]
    return wrong and f"{len(wrong)} bytes from {wrong[0]} on differ", seen
