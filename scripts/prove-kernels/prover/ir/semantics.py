"""What the instructions without side effects compute. `difftest.py` compares each with LLVM and the processor."""

import operator
import re
from functools import reduce

import z3
from z3 import And, BitVecNumRef, BitVecVal, Extract, If, LShR, Not, Or, SignExt, UGE, UGT, ULE, ULT, ZeroExt

from ..values import Value, any_of, concat, formula, known, same, select

# For bytes without a value. Unlike uninitialized memory, LLVM's `poison` spreads to the whole lane.
UNDEF, POISON = BitVecVal(0, 8), BitVecVal(1, 8)


def undefined(size, kind=UNDEF):
    return Value([(kind, 0, True)] * size)


def has_poison(*values):
    return any(it[0] is POISON for value in values for it in value.bytes)


def as_lanes(value, size):
    if not has_poison(value):
        return value
    return Value.join(undefined(len(it), POISON) if has_poison(it) else it for it in value.split(size))


def number(value, bits):
    return value.term if bits % 8 == 0 else z3.simplify(Extract(bits - 1, 0, value.term))


def truth(value):
    return known(Extract(0, 0, value.term) == 1)


def wrapped(term, poison=False):
    """A number of any size, or a condition."""
    if z3.is_bool(term):
        return Value.of(If(term, BitVecVal(1, 8), BitVecVal(0, 8)), poison)
    return Value.of(ZeroExt(-term.size() % 8, term), poison)


def computed(function, values, bits):
    """`function` gets numbers of so many bits."""
    poison = any_of(it.poison for it in values)
    result = wrapped(function(*(number(it, bits) for it in values)), poison)
    return undefined(len(result), POISON if has_poison(*values) else UNDEF) if poison is True else result


def lanewise(function, values, bits):
    return Value.join(computed(function, it, bits) for it in zip(*(it.split((bits + 7) // 8) for it in values)))


def pieces(*values):
    """Splits them wherever one has another term."""
    start = 0
    for at in range(1, len(values[0])):
        for value in values:
            (a, i, poison), (b, j, other) = value.bytes[at - 1 : at + 1]
            is_constant = isinstance(a, BitVecNumRef) and isinstance(b, BitVecNumRef) and poison is other
            if not (is_constant and at % 8 or a is b and i + 1 == j):
                yield [it[start:at] for it in values]
                start = at
                break
    yield [it[start:] for it in values]


def chosen(holds, a, b, poison=False):
    """`a` or else `b`."""
    if isinstance(holds, bool) and poison is False:
        return a if holds else b
    parts = []
    for a, b in pieces(a, b):
        if has_poison(a, b):
            parts.append(undefined(len(a), POISON))
            continue
        pairs = zip(a.poisons, b.poisons)
        poisons = [x if same(x, y) else known(If(holds, formula(x), formula(y))) for x, y in pairs]
        a, b = (
            (b, b) if all(it is True for it in a.poisons) else (a, a) if all(it is True for it in b.poisons) else (a, b)
        )
        parts.append(Value.of(If(holds, a.term, b.term), [any_of([poison, it]) for it in poisons]))
    return Value.join(parts)


def picked(index, choices):
    """For an index that is in range."""
    poisons = [known(select(index, list(map(formula, it)))) for it in zip(*(it.poisons for it in choices))]
    return Value.join(Value.of(select(index, [it.term for it in part])) for part in pieces(*choices)).poisoned(poisons)


def is_choice(term):
    return z3.is_app_of(term, z3.Z3_OP_ITE)


def mask_of(term):
    """The condition, if all bits stand for one."""
    if is_choice(term) and all(isinstance(it, BitVecNumRef) for it in term.children()[1:]):
        ways = tuple(it.as_signed_long() for it in term.children()[1:])
        return {(-1, 0): term.arg(0), (0, -1): Not(term.arg(0))}.get(ways)


def bitwise(opcode, a, b):
    """With masks turned into choices, which solvers are better at."""
    on_bits, on_conditions = {"and": (operator.and_, And), "or": (operator.or_, Or), "xor": (operator.xor, z3.Xor)}[
        opcode
    ]
    masks = mask_of(a), mask_of(b)
    if all(it is not None for it in masks):
        return If(on_conditions(*masks), BitVecVal(-1, a.size()), 0)
    if is_choice(a) and is_choice(b) and a.arg(0).eq(b.arg(0)):
        return If(a.arg(0), on_bits(a.arg(1), b.arg(1)), on_bits(a.arg(2), b.arg(2)))
    for mask, other in zip(masks, (b, a)):
        if mask is not None:
            return If(mask, on_bits(other, -1), on_bits(other, 0))
    return on_bits(a, b)


SEMANTICS = {}


def op(names):
    def register(function):
        SEMANTICS.update(dict.fromkeys(names.split(), function))
        return function

    return register


def name_of(it):
    """Without the types in the names of intrinsics."""
    if it.opcode != "call":
        return it.opcode
    return re.sub(r"(\.(v\d+)?[ip]\d+)+$", "", it.detail.value) if it.detail.kind == "global" else None


def execute(m, it, values):
    """`m.require()` is for what is undefined at once, and `m.violates()` for what makes the result poison."""
    return SEMANTICS[name_of(it)](m, it, *values)


def product_fits(a, b, is_signed):
    """For sure."""
    bits = a.size()
    a, b = (b, a) if isinstance(a, BitVecNumRef) else (a, b)
    if isinstance(b, BitVecNumRef) and not is_signed:
        return ULE(a, ((1 << bits) - 1) // max(b.as_long(), 1))
    if isinstance(b, BitVecNumRef):
        most = ((1 << bits - 1) - 1) // max(abs(b.as_signed_long()), 1)
        return Or(b == 0, b == 1, And(-most <= a, a <= most))
    if not is_signed:
        return Or([And(LShR(a, it) == 0, LShR(b, bits - it) == 0) for it in range(bits + 1)])
    is_below = lambda x, log: And(-(1 << log) < x, x <= (1 << log) - 1)
    return Or([And(is_below(a, it), is_below(b, bits - 1 - it)) for it in range(bits)])


ARITHMETIC = {"add": operator.add, "sub": operator.sub, "mul": operator.mul}
DIVISIONS = {"udiv": z3.UDiv, "sdiv": operator.truediv, "urem": z3.URem, "srem": z3.SRem}
SHIFTS = {"shl": operator.lshift, "lshr": LShR, "ashr": operator.rshift}
EXTENSIONS = {"u": ZeroExt, "s": SignExt}


def overflows(opcode, sign, a, b):
    extra, extend = a.size() if opcode == "mul" else 1, EXTENSIONS[sign]
    exact = ARITHMETIC[opcode](extend(extra, a), extend(extra, b))
    if sign + opcode == "umul":
        return Extract(2 * extra - 1, extra, exact) != 0
    return exact != extend(extra, ARITHMETIC[opcode](a, b))


def breaks(flag, it, a, b=None):
    opcode = it.opcode
    if opcode == "mul":
        return Not(product_fits(a, b, flag == "nsw"))
    if opcode in ARITHMETIC:
        return overflows(opcode, flag[1], a, b)
    if flag == "count":
        return UGE(b, b.size())
    if opcode == "shl":
        return SHIFTS["lshr" if flag == "nuw" else "ashr"](a << b, b) != a
    if opcode in SHIFTS:
        return LShR(a, b) << b != a
    if opcode in DIVISIONS:
        return DIVISIONS[opcode[0] + "rem"](a, b) != 0
    if opcode == "trunc":
        bits = it.type.lane.bits
        return EXTENSIONS[flag[1]](a.size() - bits, Extract(bits - 1, 0, a)) != a
    return {"disjoint": lambda: a & b != 0, "nneg": lambda: a < 0, "samesign": lambda: (a < 0) != (b < 0)}[flag]()


def flagged(function):
    """Adds the poison for promises that are broken."""

    def checked(m, it, *values):
        result, flags = function(m, it, *values), sorted(it.flags) + ["count"] * (it.opcode in SHIFTS)
        if not flags:
            return result
        lane, lanes = it.operands[0].type.lane, []
        for out, *ins in zip(result.split(it.type.lane.size), *(value.split(lane.size) for value in values)):
            if m.masks_hide:
                m.require("no poison comes of it", Not(formula(Value.join(ins[flags == ["count"] :]).poison)))
            is_clean, terms = Not(formula(Value.join(ins).poison)), [number(value, lane.bits) for value in ins]
            poison = any_of(
                m.violates(f"{it.opcode} {flag}", And(is_clean, breaks(flag, it, *terms))) for flag in flags
            )
            lanes.append(out if poison is False else out.poisoned([any_of([poison, old]) for old in out.poisons]))
        return Value.join(lanes)

    return checked


@op("add sub mul")
@flagged
def _(m, it, a, b):
    return lanewise(ARITHMETIC[it.opcode], [a, b], it.type.lane.bits)


@op("udiv sdiv urem srem")
@flagged
def _(m, it, a, b):
    def divided(x, y):
        is_least = Or(formula(a.poison), x == 1 << x.size() - 1)
        m.require("the division is defined", And(y != 0, Not(And(it.opcode[0] == "s", is_least, y == -1))))
        return DIVISIONS[it.opcode](x, y)

    m.require("the divisor is defined", Not(formula(b.poison)))
    return lanewise(divided, [a, b], it.type.lane.bits)


def shifted(opcode, value, by):
    """A lane. Whole bytes are moved as they are."""
    size, count = len(value), by.term
    if opcode == "ashr" or by.poison is not False or not isinstance(count, BitVecNumRef) or count.as_long() % 8:
        return computed(SHIFTS[opcode], [value, by], 8 * size)
    count = min(count.as_long() // 8, size)
    return Value.zero(count) + value[: size - count] if opcode == "shl" else value[count:] + Value.zero(count)


def all_shifted(opcode, value, by, size):
    return Value.join(shifted(opcode, a, b) for a, b in zip(value.split(size), by.split(size)))


@op("shl lshr ashr")
@flagged
def _(m, it, a, b):
    if it.type.kind == "vector":
        return all_shifted(it.opcode, a, b, it.type.lane.size)
    return computed(SHIFTS[it.opcode], [a, b], it.type.bits)


@op("and or xor")
@flagged
def _(m, it, a, b):
    if it.type.lane.bits == 1:
        function = {"and": And, "or": Or, "xor": z3.Xor}[it.opcode]
        return lanewise(lambda x, y: function(x == 1, y == 1), [a, b], 1)
    parts = pieces(a, b) if it.type.kind == "vector" else [[a, b]]

    def combined(part):
        result = computed(lambda x, y: bitwise(it.opcode, x, y), part, 8 * len(part[0]))
        if result.poison is False or not m.masks_hide or it.opcode == "xor" or has_poison(*part):
            return result
        decides = Or([And(Not(formula(a.poison)), a.term == -(it.opcode == "or")) for a in part])
        return Value.of(bitwise(it.opcode, *(a.term for a in part)), known(And(formula(result.poison), Not(decides))))

    return Value.join(map(combined, parts))


COMPARISONS = {"eq": operator.eq, "ne": operator.ne, "ult": ULT, "ule": ULE, "ugt": UGT, "uge": UGE}
COMPARISONS |= {"slt": operator.lt, "sle": operator.le, "sgt": operator.gt, "sge": operator.ge}


@op("icmp")
@flagged
def _(m, it, a, b):
    return lanewise(COMPARISONS[it.detail], [a, b], it.operands[0].type.lane.bits)


@op("trunc")
@flagged
def _(m, it, value):
    return lanewise(lambda x: Extract(it.type.lane.bits - 1, 0, x), [value], it.operands[0].type.lane.bits)


@op("zext sext")
@flagged
def _(m, it, value):
    narrow, wide = it.operands[0].type.lane.bits, it.type.lane.bits
    if narrow == 1:
        return lanewise(lambda x: If(x == 1, BitVecVal(1 if it.opcode == "zext" else -1, wide), 0), [value], 1)
    return lanewise(lambda x: (ZeroExt if it.opcode == "zext" else SignExt)(wide - narrow, x), [value], narrow)


def as_float(term):
    return z3.fpBVToFP(term, {32: z3.Float32(), 64: z3.Float64()}[term.size()])


@op("fadd fsub fmul")
def _(m, it, *values):
    """Which NaN it is cannot be told. Lanes may have any."""

    def lane(*values):
        exact = getattr(z3, "fp" + it.opcode[1:].title())(z3.RNE(), *(as_float(a.term) for a in values))
        is_odd = (it.type.kind != "vector" or m.compares_bits) and m.violates("NaN", z3.fpIsNaN(exact))
        return Value.of(m.bits_of_float(exact), any_of([Value.join(values).poison, is_odd]))

    return Value.join(map(lane, *(a.split(it.type.lane.size) for a in values)))


def whole_part(x):
    """Of the magnitude of a float below 2^32."""
    return LShR(x << 8 | 1 << 31, 158 - (LShR(x, 23) & 255))


@op("fptosi fptoui")
def _(m, it, value):
    if (it.operands[0].type.text, it.type.text) == ("float", "i32"):
        x, limit = value.term, lambda log: ULT(value.term & (1 << 31) - 1, 127 + log << 23)
        fits = Or(limit(31), x == 256 + 158 << 23) if it.opcode == "fptosi" else If(x < 0, limit(0), limit(32))
        poison = any_of([value.poison, m.violates("the number fits", And(Not(formula(value.poison)), Not(fits)))])
        return Value.of(If(x < 0, -whole_part(x), whole_part(x)), poison)
    assert it.opcode == "fptosi"
    float_, bits = as_float(value.term), it.type.bits
    limit = z3.FPVal(2.0 ** (bits - 1), float_.sort())
    fits = And(z3.fpGEQ(z3.fpRoundToIntegral(z3.RTZ(), float_), -limit), z3.fpLT(float_, limit))
    poison = any_of([value.poison, m.violates("the number fits", Not(fits))])
    return Value.of(z3.fpToSBV(z3.RTZ(), float_, z3.BitVecSort(bits)), poison)


@op("bitcast")
def _(m, it, value):
    return cast(value, it.operands[0].type, it.type)


def cast(value, from_, to):
    if from_.lane.bits == 1:
        value = wrapped(concat([number(lane, 1) for lane in value.split(1)]), value.poison)
    if to.lane.bits == 1:
        return Value.join(wrapped(Extract(at, at, value.term) == 1, value.poison) for at in range(to.count))
    return as_lanes(value, to.lane.size)


@op("freeze")
def _(m, it, value):
    """What is left in some register is none of our business."""
    return Value([(UNDEF, 0, True) if byte[0] is POISON else byte for byte in value.bytes])


@op("llvm.expect")
def _(m, it, value, expected):
    return value


@op("select")
def _(m, it, holds, a, b):
    size = len(a) // len(holds)
    lanes = zip(holds.split(1), a.split(size), b.split(size))
    return Value.join(chosen(truth(c), x, y, c.poison) for c, x, y in lanes)


def lane_at(m, it, index):
    m.require("the lane exists", And(Not(formula(index.poison)), ULT(index.term, it.operands[0].type.count)))
    return index.term


@op("extractelement")
def _(m, it, vector, index):
    index, lanes = lane_at(m, it, index), vector.split(it.type.size)
    return lanes[index.as_long() % len(lanes)] if isinstance(index, BitVecNumRef) else picked(index, lanes)


@op("insertelement")
def _(m, it, vector, value, index):
    index, lanes = lane_at(m, it, index), vector.split(len(value))
    is_at = (lambda at: index.as_long() == at) if isinstance(index, BitVecNumRef) else lambda at: index == at
    return Value.join(chosen(is_at(at), value, lane) for at, lane in enumerate(lanes))


@op("shufflevector")
def _(m, it, a, b):
    size = it.type.lane.size
    lanes = (a + b).split(size)
    return Value.join(undefined(size, POISON) if at is None else lanes[at] for at in it.detail)


@op("extractvalue")
def _(m, it, value):
    return value[it.detail : it.detail + it.type.size]


@op("insertvalue")
def _(m, it, value, member):
    value = value[: it.detail] + member + value[it.detail + len(member) :]
    for field, start, end in zip(it.type.fields, it.type.offsets, it.type.offsets[1:]):
        value.bytes[start + field.size : end] = undefined(end - start - field.size).bytes
    return value


def bits_of(x):
    return [Extract(at, at, x) for at in range(x.size())]


def zeros_in_front(bits):
    count = BitVecVal(len(bits), 8)
    for at, bit in reversed(list(enumerate(bits))):
        count = If(bit == 1, at, count)
    return ZeroExt(len(bits) - 8, count)


@op("llvm.cttz llvm.ctlz")
def _(m, it, value, is_zero_poison):
    def counted(lane):
        count = zeros_in_front(bits_of(lane.term)[:: 1 if "cttz" in it.detail.value else -1])
        is_broken = And(truth(is_zero_poison), Not(formula(lane.poison)), lane.term == 0)
        return Value.of(count, any_of([lane.poison, m.violates("zeros are counted up to a one", is_broken)]))

    return Value.join(map(counted, value.split(it.type.lane.size)))


@op("llvm.abs")
def _(m, it, value, is_least_poison):
    x = value.term
    assert x.size() == it.type.bits
    is_broken = And(truth(is_least_poison), Not(formula(value.poison)), x == 1 << x.size() - 1)
    return Value.of(If(x < 0, -x, x), any_of([value.poison, m.violates("the magnitude fits", is_broken)]))


def clamped(x, low, high, bits):
    return If(x < low, low, If(x > high, high, Extract(bits - 1, 0, x)))


def saturated(x, bits):
    return clamped(x, -1 << bits - 1, (1 << bits - 1) - 1, bits)


def nearest_float(x):
    """Or else the even one."""
    magnitude = If(x < 0, -x, x)
    zeros = zeros_in_front(bits_of(magnitude)[::-1])
    normalized = magnitude << zeros
    rounded = LShR(normalized, 8) + If(UGT(normalized & 255 | LShR(normalized, 8) & 1, 128), BitVecVal(1, 32), 0)
    return If(x == 0, 0, (157 - zeros << 23) + rounded | x & 1 << 31)


@op("sitofp")
def _(m, it, value):
    if (it.operands[0].type.lane.text, it.type.lane.text) != ("i32", "float"):
        raise NotImplementedError(it.text)
    return lanewise(nearest_float, [value], 32)


def nearest_integer(x):
    exponent = ZeroExt(56, Extract(30, 23, x))
    fixed = ZeroExt(32, x & 0x7FFFFF | 0x800000) << exponent - 126
    rounded = Extract(55, 24, fixed + 0x7FFFFF + (LShR(fixed, 24) & 1))
    return If(UGE(exponent, 158), 1 << 31, If(ULT(exponent, 126), 0, If(x < 0, -rounded, rounded)))


def shifted_either_way(x, by, right=LShR):
    by = SignExt(x.size() - 8, Extract(7, 0, by))
    return If(by < 0, right(x, -by), x << by)


def extracted(x, mask):
    result = BitVecVal(0, x.size())
    for bit, is_taken in reversed(list(zip(bits_of(x), bits_of(mask)))):
        result = If(is_taken == 1, result << 1 | ZeroExt(x.size() - 1, bit), result)
    return result


LANEWISE = {
    "ctpop": lambda x: ZeroExt(x.size() - 8, z3.Sum([ZeroExt(7, it) for it in bits_of(x)])),
    "bswap": lambda x: concat(Value.of(x).lanes(1)[::-1]),
    "bitreverse": lambda x: concat(bits_of(x)[::-1]),
    "pext": extracted,
    "fshl": lambda a, b, by: a << (by & a.size() - 1) | LShR(LShR(b, 1), ~by & a.size() - 1),
    "fshr": lambda a, b, by: LShR(b, by & a.size() - 1) | a << 1 << (~by & a.size() - 1),
    "umin aarch64.neon.umin": lambda a, b: If(ULE(a, b), a, b),
    "umax aarch64.neon.umax": lambda a, b: If(UGE(a, b), a, b),
    "smin aarch64.neon.smin": lambda a, b: If(a <= b, a, b),
    "smax aarch64.neon.smax": lambda a, b: If(a >= b, a, b),
    "uadd.sat aarch64.neon.uqadd": lambda a, b: If(overflows("add", "u", a, b), -1, a + b),
    "usub.sat aarch64.neon.uqsub": lambda a, b: If(ULE(a, b), 0, a - b),
    "sadd.sat aarch64.neon.sqadd": lambda a, b: saturated(SignExt(1, a) + SignExt(1, b), a.size()),
    "ssub.sat aarch64.neon.sqsub": lambda a, b: saturated(SignExt(1, a) - SignExt(1, b), a.size()),
    "x86.bmi.bzhi.64": lambda x, count: x & ~(BitVecVal(-1, 64) << (count & 255)),
    "aarch64.neon.smull": lambda a, b: SignExt(a.size(), a) * SignExt(a.size(), b),
    "x86.avx2.pmulhu.w x86.sse2.pmulhu.w": lambda a, b: Extract(31, 16, ZeroExt(16, a) * ZeroExt(16, b)),
    "x86.avx2.pmulh.w x86.sse2.pmulh.w": lambda a, b: Extract(31, 16, SignExt(16, a) * SignExt(16, b)),
    "x86.sse2.cvtps2dq": nearest_integer,
    "aarch64.neon.umull": lambda a, b: ZeroExt(a.size(), a) * ZeroExt(a.size(), b),
    "aarch64.neon.sqdmulh": lambda a, b: saturated(Extract(31, 15, SignExt(16, a) * SignExt(16, b)), 16),
    "x86.avx2.pavg.w x86.sse2.pavg.w aarch64.neon.urhadd": lambda a, b: (a | b) - LShR(a ^ b, 1),
    "aarch64.neon.ushl": shifted_either_way,
    "aarch64.neon.sshl": lambda x, by: shifted_either_way(x, by, operator.rshift),
    "aarch64.neon.sqxtn": lambda x: saturated(x, x.size() // 2),
    "aarch64.neon.sqxtun": lambda x: clamped(x, 0, (1 << x.size() // 2) - 1, x.size() // 2),
}
LANEWISE = {f"llvm.{name}": function for names, function in LANEWISE.items() for name in names.split()}


@op(" ".join(LANEWISE))
def _(m, it, *values):
    return lanewise(LANEWISE[name_of(it)], values, it.operands[0].type.lane.bits)


@op(" ".join(f"llvm.{sign}{opcode}.with.overflow" for sign in EXTENSIONS for opcode in ARITHMETIC))
def _(m, it, a, b):
    sign, opcode, bits = it.detail.value[5], it.detail.value[6:9], 8 * len(a)
    result = computed(ARITHMETIC[opcode], [a, b], bits) + computed(
        lambda x, y: overflows(opcode, sign, x, y), [a, b], bits
    )
    return result + undefined(it.type.size - len(result))


@op(" ".join(f"llvm.vector.reduce.{it}" for it in ["add", "or", "umin", "umax", "smin", "smax"]))
def _(m, it, value):
    function = (LANEWISE | {"llvm.add": operator.add, "llvm.or": operator.or_})[
        name_of(it).replace("vector.reduce.", "")
    ]
    return computed(lambda *lanes: reduce(function, lanes), value.split(it.type.size), it.type.bits)


def x86(names):
    """For vectors of all sizes."""
    sets, sizes = "sse sse2 ssse3 sse41 avx avx2 avx512".split(), ["", ".128", ".256", ".512"]
    return op(" ".join(f"llvm.x86.{a}.{b}{c}" for a in sets for b in names.split() for c in sizes))


X86_SHIFTS = {"psll": "shl", "psrl": "lshr", "psra": "ashr"}


@x86(" ".join(f"{a}{b}.{c}" for a in X86_SHIFTS for b in ("", "i", "v") for c in "wdq"))
def _(m, it, value, by):
    bits, name = it.type.lane.bits, it.detail.value.split(".")[3]
    if name[-1] != "v":
        count = computed(
            lambda x: ZeroExt(bits - 8, If(ULT(x, bits), Extract(7, 0, x), bits)), [by[:8]], 8 * len(by[:8])
        )
        by = Value.join([count] * it.type.count)
    return all_shifted(X86_SHIFTS[name[:4]], value, by, bits // 8)


@x86("permd permvar.qi permvar.si vpermi2var.qi vpermi2var.q")
def _(m, it, table, indices, more=Value([])):
    lanes = (table + more).split(it.type.lane.size)
    found = [(picked(index.term, lanes), index.poison) for index in indices.split(it.type.lane.size)]
    return Value.join(chosen(True, lane, lane, poison) for lane, poison in found)


@x86("pternlog.q")
def _(m, it, a, b, c, table):
    rows = [row for row in range(8) if table.term.as_long() >> row & 1]
    term = lambda row, *x: reduce(operator.and_, (y if row >> 2 - at & 1 else ~y for at, y in enumerate(x)))
    return lanewise(lambda *x: reduce(operator.or_, (term(row, *x) for row in rows), x[0] & 0), [a, b, c], 64)


@x86("phminposuw")
def _(m, it, value):
    def least(*lanes):
        both = (z3.Concat(lane, BitVecVal(at, 16)) for at, lane in enumerate(lanes))
        return ZeroExt(96, z3.RotateLeft(reduce(lambda a, b: If(ULT(a, b), a, b), both), 16))

    return computed(least, value.split(2), 128)


@x86("mask.compress")
def _(m, it, value, others, mask):
    packed, count, bits = BitVecVal(0, 8 * len(value)), BitVecVal(0, 8 * len(value)), it.type.lane.bits
    for lane, is_kept in reversed(list(zip(value.lanes(bits // 8), map(truth, mask.split(1))))):
        packed = If(is_kept, packed << bits | ZeroExt(packed.size() - bits, lane), packed)
        count = If(is_kept, count << bits | (1 << bits) - 1, count)
    return Value.of(packed | others.term & ~count, (value + others + mask).poison)


def summed(function, count):
    """Of so many neighbors, which get widened first."""

    def execute(m, it, *values):
        narrow, wide = it.operands[0].type.lane.size, it.type.lane.bits
        total = lambda *x: z3.Sum([function(wide, *lanes) for lanes in zip(*(Value.of(a).lanes(narrow) for a in x))])
        return lanewise(total, values, 8 * narrow * count)

    return execute


x86("psad.bw")(summed(lambda bits, a, b: ZeroExt(bits - 8, If(ULT(a, b), b - a, a - b)), 8))
x86("pmadd.wd pmaddw.d")(summed(lambda bits, a, b: SignExt(16, a) * SignExt(16, b), 2))


@x86("pmadd.ub.sw")
def _(m, it, a, b):
    product = lambda x, y, at: ZeroExt(10, Extract(at + 7, at, x)) * SignExt(10, Extract(at + 7, at, y))
    return lanewise(lambda x, y: saturated(product(x, y, 0) + product(x, y, 8), 16), [a, b], 16)


op("llvm.aarch64.neon.saddlp")(summed(lambda bits, a: SignExt(bits // 2, a), 2))
op("llvm.aarch64.neon.uaddlp")(summed(lambda bits, a: ZeroExt(bits // 2, a), 2))


@op("llvm.aarch64.neon.tbl2 llvm.aarch64.neon.tbl4")
def _(m, it, *values):
    parts = [looked_up(table, values[-1], lambda index, at=at: index >> 4 != at) for at, table in enumerate(values[:-1])]
    return lanewise(lambda *x: reduce(operator.or_, x), parts, 8)


@op("llvm.aarch64.neon.tbx4")
def _(m, it, others, *tables_and_indices):
    *tables, indices = tables_and_indices
    cells, pairs = Value.join(tables).split(1), zip(others.split(1), indices.split(1))
    return Value.join(chosen(known(UGE(b.term, 64)), a, picked(b.term, cells), b.poison) for a, b in pairs)


@op("llvm.aarch64.neon.vsri")
def _(m, it, kept, moved, by):
    bits, by = it.type.lane.bits, by.term.as_long()
    return lanewise(lambda a, b: a & -1 << bits - by | LShR(b, by), [kept, moved], bits)


def looked_up(table, indices, is_out):
    def byte(index):
        if isinstance(index.term, BitVecNumRef):
            found = table.split(1)[index.term.as_long() % 16]
        else:
            found = picked(index.term, table.split(1))
        return chosen(known(is_out(index.term)), Value.zero(1), found, index.poison)

    return Value.join(map(byte, indices.split(1)))


@x86("pshuf.b")
def _(m, it, table, indices):
    return Value.join(looked_up(a, b, lambda x: x < 0) for a, b in zip(table.split(16), indices.split(16)))


@op("llvm.aarch64.neon.tbl1")
def _(m, it, table, indices):
    return looked_up(table, indices, lambda x: UGE(x, 16))


@x86("packssdw packsswb packusdw packuswb")
def _(m, it, a, b):
    narrowed = LANEWISE["llvm.aarch64.neon." + ("sqxtn" if "packss" in it.detail.value else "sqxtun")]
    return lanewise(narrowed, [a[:16] + b[:16] + a[16:] + b[16:]], it.operands[0].type.lane.bits)


@x86("pblendvb")
def _(m, it, a, b, mask):
    parts = []
    for a, b, mask in pieces(a, b, mask):
        size = 1 if mask_of(mask.term) is None else len(mask)
        lanes = zip(a.split(size), b.split(size), mask.split(size))
        parts += [chosen(known(sign.term < 0), y, x, sign.poison) for x, y, sign in lanes]
    return Value.join(parts)


@x86("blendvps")
def _(m, it, a, b, mask):
    lanes = zip(a.split(4), b.split(4), mask.split(4))
    return Value.join(chosen(known(sign.term < 0), y, x, sign.poison) for x, y, sign in lanes)


@x86("pmovmskb movmsk.ps")
def _(m, it, value):
    tops = [lane[-1:] for lane in value.split(it.operands[0].type.lane.size)]
    return computed(lambda *x: ZeroExt(32 - len(x), concat([Extract(7, 7, it) for it in x])), tops, 8)


@x86("ptestc ptestz")
def _(m, it, a, b):
    flip = -1 if "testc" in it.detail.value else 0
    holds = And([bitwise("and", z3.simplify(x.term ^ flip), y.term) == 0 for x, y in pieces(a, b)])
    return Value.of(If(holds, BitVecVal(1, 32), 0), (a + b).poison)


@op("llvm.aarch64.neon.addp llvm.aarch64.neon.uminp llvm.aarch64.neon.umaxp")
def _(m, it, a, b):
    lanes, function = (a + b).split(it.type.lane.size), LANEWISE.get(name_of(it)[:-1], operator.add)
    return Value.join(computed(function, pair, it.type.lane.bits) for pair in zip(lanes[::2], lanes[1::2]))


@op("llvm.aarch64.neon.uaddv")
def _(m, it, value):
    lane = it.operands[0].type.lane
    return computed(lambda *x: ZeroExt(it.type.bits - lane.bits, z3.Sum(x)), value.split(lane.size), lane.bits)
