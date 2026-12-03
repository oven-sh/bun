"""Most functions of the Brotli decoder do not panic, whatever the state."""

import re
from functools import partial

from z3 import BitVec

from prover.ir.engine import Loop, source
from prover.ir.memory import Pointer, Region
from prover.ir.safe import Kernel, Mixed, Run
from prover.ir.semantics import wrapped
from prover.values import Value

from .brotli_window import module

OURS = r"src/(decoder/\S+|memory|dictionary|transform|context|format|highway/brotli_decoder).rs:[^{]"
OPAQUE = OURS + "|drop_glue.*(Vec|Box|Codes)|cache.rs|raw_vec/|swap_nonoverlapping"
# In the states that `brotli_window.py`, `brotli_trees.py` and `brotli_lists.py` are about.
ELSEWHERE = r"ring_buffer.rs:|:push_here|:extend_unzeroed|:large_window|"
ELSEWHERE += r"brotli_decoder.rs:(set|push_\w+)$|memory.rs:(?!append_what|resize)"
UNPROVED = (
    "input.split_at(used)",
    "buffered.split_at(count)",
    "bits_for_256 = (",
    "modes.split_at_mut(",
    "output.append(",
)
UNROLLED = ("for (high_bits, next)", "for lane in")


class Everywhere(Run):
    """Cuts all loops."""

    def cut_at(self, frame):
        function, code = frame.function, frame.function.blocks[frame.label]
        if (
            function.order
            and frame.label in function.loop_heads
            and frame.index == sum(it.opcode == "phi" for it in code)
        ):
            return None if any(a in source(function, b) for a in UNROLLED for b in code) else LOOP


class Anywhere(Kernel):
    Run = Everywhere


LOOP = Loop("")


def kernel(function):
    """What small structs hold stays the same from one read to the next."""
    records = {}
    for it in function.parameters:
        if 0 < (size := int(it.attributes.get("dereferenceable", "0")[0])) < 256:
            step = min(it.attributes.get("align", 1), 8)
            cells = (Value.of(BitVec(f"{it.value}+{at}", 8 * step)) for at in range(0, size, step))
            records[it.value] = Region(it.value, Mixed(Value.join(cells), True, set()), depth=0)

    def enter(s):
        given = {name: s.point(Pointer(it, 0, 0)) for name, it in records.items()}
        s.enter(
            function, [given.get(it.value) or wrapped(BitVec(it.value, it.type.bits)) for it in function.parameters]
        )
        return {}

    contracts = dict.fromkeys(["asm run", "asm decompress"], lambda s, call, _: s.unknown(call.type))
    options = dict(
        contracts=contracts, skipped=OPAQUE, tables="alloc_|anon", panics=UNPROVED, may_loop=True, dead=[""]
    )
    options["tracks_arrays"] = False
    return Anywhere(
        function.name, function, [it.parts[0] for it in records.values()], [enter], [], lambda s: {}, **options
    )


def called_from(function, seen):
    seen.add(function)
    for it in (it for block in function.blocks.values() for it in block):
        for name in set(re.findall(r'@"?([\w.$]+)', it.text)) & function.module.bodies.keys():
            if (callee := function.module.function(name)) not in seen:
                called_from(callee, seen)
    return seen


def functions():
    for arch in ("x64", "arm64"):
        m, seen = module(arch), set()
        for name in filter(re.compile(r"_RNvM\w+_7Decoder").match, m.bodies):
            called_from(m.function(name), seen)
        for it in sorted(filter(lambda it: it.location, seen), key=lambda it: it.name):
            if re.search(OURS, place := f"{it.location[0]}:{it.source_name}") and not re.search(ELSEWHERE, place):
                yield f"{it.location[0].name}:{it.source_name}/{arch}", partial(kernel, it)
