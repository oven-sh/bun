"""For wrappers in `src/highway` whose kernels are in `src/jsc/bindings`."""

from functools import partial

from z3 import And, BitVec, BitVecVal, Implies, LShR, Not, ULE, ULT

from prover.ir.build import clang_module, rust_module
from prover.ir.engine import Kernel
from prover.ir.memory import Bytes, ForAll, Hostile, Partial, Pointer, Region, Struct
from prover.ir.semantics import bits_of, computed, undefined, zeros_in_front
from prover.ir.staged import resized
from prover.values import Value, formula

# In `hwy::ChosenTarget`.
AVX3_DL, AVX2, SSSE3 = 1 << 8, 1 << 10, 1 << 13
TARGETS = [("avx2", "x64", AVX2), ("ssse3", "x64", SSSE3), ("neon", "arm64", 0)]


def modules(build, name, functions, items="", others=()):
    """`build` is like `x64-checks-on` or `arm64-checks-off-optimized`."""
    arch, _, checks, *is_optimized = build.split("-")
    items += "".join(f"#[unsafe(no_mangle)]\nfn prove_{name}{rest}\n" for name, rest in functions.items())
    sources = [f"src/jsc/bindings/highway_{it}.cpp" for it in [name, *others]]
    rust = rust_module(arch, {f"{name}.rs": items}, f"-Coverflow-checks={checks}")
    return [rust, *(clang_module(arch, it, bool(is_optimized)) for it in sources)]


def kernel(modules, name, parts, enter, cuts, postcondition, best=AVX2, contracts={}, dead=(), **options):
    """On x64, Highway has found `best`, and maybe targets for which there is no code."""
    chosen = Region("chosen", Bytes(0, Value.of(BitVec("targets", 64) & ~(1 | AVX2) | best)), align=8)
    contracts = contracts | {
        "_ZN3hwy15GetChosenTargetEv": lambda s, *_: s.point(Pointer(chosen, 0, 0)),
        "asm LeadingZeros": lzcnt,
    }
    options["globals"] = {"highwayChooseTarget": Region("is_chosen", Bytes(0, Value.of(BitVecVal(1, 64))), align=8)}
    [function] = [it.function(symbol) for it in modules for symbol in it.bodies if symbol in (name, f"prove_{name}")]
    dead = [*dead, "static const bool chosen ="]
    return Kernel(name, function, parts, [enter], cuts, postcondition, modules, contracts, dead=dead, **options)


def lzcnt(s, it, arguments):
    assert it.detail.value[0] in ("lzcnt $0, $0", "lzcnt $1, $0", "lzcnt $1, ${0:k}")
    count = computed(lambda x: zeros_in_front(bits_of(x)[::-1]), arguments, 8 * len(arguments[0]))
    return count + Value.zero(it.type.size - len(count))


def for_targets(modules, functions, targets=TARGETS):
    """Each function takes `kernel()` without what is known here, and the target."""
    for name, arch, best in targets:
        make = lambda *a, arch=arch, best=best, **b: kernel(modules(f"{arch}-checks-on"), *a, best=best, **b)
        for it in functions:
            yield f"{it.__name__}/{name}", partial(it, make, best)


def noise(name, size, align=1, is_writable=False):
    return Region(name, Hostile(0, size, is_writable), align=align).parts[0]


def result(size, align):
    return Region("result", Bytes(0, undefined(size), True), align=align).parts[0]


def is_defined(s, part):
    return Not(Value(s.memory[part]).poison)


def word(name):
    return Struct(name, (8, 8, {"it": (0, 8)}), is_writable=True)


def bytes_(name):
    return Region(name, Hostile(0, BitVec(f"{name}.len", 64))).parts[0]


class Vec:
    def __init__(self, name, size, is_kept=True):
        self.struct = Struct(
            f"{name} vec", (24, 8, {"capacity": (0, 8), "start": (8, 8), "len": (16, 8)}), is_writable=True
        )
        self.capacity, len_ = BitVec(f"{name} vec.capacity", 64), BitVec(f"{name} vec.len", 64)
        self.name, self.size, start = name, size, -size * len_ * is_kept
        self.part = Partial(start, start + size * self.capacity, 0)

    def invariant(self, s):
        start, len_, capacity = (s.field(self.struct, it) for it in ("start", "len", "capacity"))
        is_same = And(s.offset(start, self.part) == self.part.start, capacity == self.capacity)
        return {
            self.name: And(is_same, ULE(len_, capacity), ULT(capacity, 1 << 52)),
            f"{self.name} are initialized": ForAll(self.part, lambda at: at < self.part.start + self.size * len_),
        }


def all_(s, part, is_in, holds=lambda *_: True):
    """Of the cells with the numbers for which `is_in()`, which are initialized."""

    def fact(at):
        number, cell = resized(LShR(at, part.cell_size.bit_length() - 1)), part.read(s, at)
        return Implies(is_in(number), And(Not(formula(cell.poison)), holds(number, resized(cell.term))))

    return {part.name: ForAll(part, fact)}


def get(s, part, number):
    return resized(part.read(s, resized(number, part.bits) * part.cell_size).term)
