"""What x86-64 instructions do. `difftest.py` compares each with the processor."""

from dataclasses import dataclass, replace

import capstone
from capstone import x86
from z3 import And, BitVecVal, BoolVal, Extract, If, LShR, Not, Or, RotateRight, SignExt, UGE, ULT, Xor, ZeroExt

from .values import Value, any_of, concat, count_ones, formula, known, select, trailing_zeros

GPRS = "rax rcx rdx rbx rsp rbp rsi rdi r8 r9 r10 r11 r12 r13 r14 r15".split()
VECTORS = [f"ymm{index}" for index in range(16)]
# With their sizes, and those of the cells in which they are forgotten.
REGISTERS = {it: (8, 8) for it in GPRS} | {it: (32, 4) for it in VECTORS} | {"flags": (4, 1)}
# A byte for each, which is 0 or not.
FLAGS = ["cf", "zf", "sf", "of"]
STACK_POINTER, STACK_ALIGN = "rsp", 1
# System V
ARGUMENTS = "rdi rsi rdx rcx r8 r9".split()
CALLEE_SAVED = "rbx rsp rbp r12 r13 r14 r15".split()

PARTS = {"flags": ("flags", 0, 4)}
for full in GPRS:
    short = full[1:]
    names = [full + "d", full + "w", full + "b"] if short.isdigit() else ["e" + short, short, short.rstrip("x") + "l"]
    PARTS |= {full: (full, 0, 8)} | {name: (full, 0, size) for name, size in zip(names, [4, 2, 1])}
    if short.endswith("x"):
        PARTS[short[0] + "h"] = (full, 1, 1)
for full in VECTORS:
    PARTS |= {full: (full, 0, 32), "x" + full[1:]: (full, 0, 16)}


@dataclass(frozen=True)
class Reg:
    name: str

    @property
    def size(self):
        return PARTS[self.name][2]


@dataclass(frozen=True)
class Imm:
    value: int


@dataclass(frozen=True)
class Mem:
    """Relative to `rip`, the displacement is the address."""

    base: str | None
    index: str | None
    scale: int
    disp: int
    size: int
    align: int = 1


@dataclass(frozen=True)
class Instruction:
    address: int
    code: bytes
    text: str
    mnemonic: str
    operands: tuple

    @property
    def next(self):
        return self.address + len(self.code)

    @property
    def flow(self):
        kinds = {"jmp": "jump", "call": "call", "ret": "return"}
        return kinds.get(self.mnemonic, "branch" if self.mnemonic[0] == "j" else None)

    @property
    def target(self):
        is_direct = self.flow and self.operands and isinstance(self.operands[0], Imm)
        return self.operands[0].value if is_direct else None


_capstone = capstone.Cs(capstone.CS_ARCH_X86, capstone.CS_MODE_64)
_capstone.detail = True


def decode(code, address):
    it = next(_capstone.disasm(code, address, 1))

    def operand(op):
        if op.type == x86.X86_OP_REG:
            return Reg(it.reg_name(op.reg))
        if op.type == x86.X86_OP_IMM:
            return Imm(op.imm)
        base, index = it.reg_name(op.mem.base), it.reg_name(op.mem.index)
        assert it.mnemonic == "nop" or (not op.mem.segment and it.addr_size == 8), it
        return Mem(base, index, op.mem.scale, op.mem.disp + (address + it.size) * (base == "rip"), op.size)

    text = f"{it.mnemonic} {it.op_str}".strip()
    return Instruction(address, bytes(it.bytes), text, it.mnemonic, tuple(map(operand, it.operands)))


def address_of(m, op):
    if op.base == "rip":
        return Value.of(m.image_address(op.disp))
    parts = [(m.regs[name], scale) for name, scale in [(op.base, 1), (op.index, op.scale)] if name]
    total = sum((it.term * scale for it, scale in parts), BitVecVal(op.disp, 64))
    return Value.of(total, any_of(it.poison for it, _ in parts))


def read(m, op, size=None, align=1):
    if isinstance(op, Imm):
        return Value.of(BitVecVal(op.value, 8 * size))
    if isinstance(op, Mem):
        return m.load(address_of(m, op), op.size, max(align, op.align))
    full, start, size = PARTS[op.name]
    return m.regs[full][start : start + size]


def write(m, op, value, align=1):
    """To a vector register, as instructions with a VEX prefix do."""
    assert len(value) == op.size
    if isinstance(op, Mem):
        return m.store(address_of(m, op), value, align)
    full, start, size = PARTS[op.name]
    old = m.regs[full]
    m.set_reg(full, old[:start] + value + (old[start + size :] if size < 4 else Value.zero(len(old) - size)))


def sign(term):
    return term < 0


def bit(term, index):
    return Extract(index, index, term) == 1


def set_flags(m, poison, **flags):
    """`None` is for those that are undefined."""
    values = dict(zip(FLAGS, m.regs["flags"].split(1)))
    for name, holds in flags.items():
        byte = m.fresh(name, 8) if holds is None else If(holds, BitVecVal(1, 8), BitVecVal(0, 8))
        values[name] = Value.of(byte, holds is None or poison)
    m.set_reg("flags", Value.join(values.values()))


CONDITIONS = {
    "o": ("of", lambda of: of),
    "b": ("cf", lambda cf: cf),
    "e": ("zf", lambda zf: zf),
    "be": ("cf zf", Or),
    "s": ("sf", lambda sf: sf),
    "l": ("sf of", Xor),
    "le": ("zf sf of", lambda zf, sf, of: Or(zf, Xor(sf, of))),
}
OPPOSITES = {"no": "o", "ae": "b", "ne": "e", "a": "be", "ns": "s", "ge": "l", "g": "le"}


def condition(m, name):
    names, holds = CONDITIONS[OPPOSITES.get(name, name)]
    flags = [m.regs["flags"].split(1)[FLAGS.index(it)] for it in names.split()]
    value = holds(*(it.term != 0 for it in flags))
    return Not(value) if name in OPPOSITES else value, Value.join(flags).poison


SEMANTICS = {}


def op(names, feature=None):
    """AVX counts as AVX2."""

    def register(function):
        for name in names.split():
            SEMANTICS[name] = (function, feature)
        return function

    return register


def feature_of(it):
    return SEMANTICS.get(it.mnemonic, (None, None))[1]


def execute(m, it):
    """Returns `(condition, poison, target)` for what may jump."""
    if it.mnemonic not in SEMANTICS:
        raise NotImplementedError(f"no semantics for `{it.text}`")
    return SEMANTICS[it.mnemonic][0](m, it, *it.operands)


@op("nop prefetcht0 prefetchw")
def _(m, it, *operands):
    pass


@op("mov movabs")
def _(m, it, to, from_):
    write(m, to, read(m, from_, to.size))


@op("movzx")
def _(m, it, to, from_):
    write(m, to, read(m, from_) + Value.zero(to.size - from_.size))


@op("movsx movsxd")
def _(m, it, to, from_):
    value = read(m, from_)
    write(m, to, Value.of(SignExt(8 * (to.size - from_.size), value.term), value.poison))


@op("lea")
def _(m, it, to, from_):
    write(m, to, address_of(m, from_)[: to.size])


@op("add sub cmp inc dec")
def _(m, it, to, from_=Imm(1)):
    left, right = read(m, to), read(m, from_, to.size)
    a, b, poison = left.term, right.term, (left + right).poison
    if it.mnemonic in ("add", "inc"):
        result = a + b
        carry, zero, overflow = ULT(result, a), result == 0, And(sign(a) == sign(b), sign(result) != sign(a))
    else:
        result = a - b
        carry, zero, overflow = ULT(a, b), a == b, And(sign(a) != sign(b), sign(result) != sign(a))
    set_flags(m, poison, zf=zero, sf=sign(result), of=overflow)
    if it.mnemonic not in ("inc", "dec"):
        set_flags(m, poison, cf=carry)
    if it.mnemonic != "cmp":
        write(m, to, Value.of(result, poison))


@op("adc sbb")
def _(m, it, to, from_):
    (carry, poison), left, right = condition(m, "b"), read(m, to), read(m, from_, to.size)
    if to != from_ or it.mnemonic == "adc":
        poison = any_of([poison, (left + right).poison])
    bits, function = 8 * to.size, (lambda a, b: a + b) if it.mnemonic == "adc" else (lambda a, b: a - b)
    total = lambda extend, by: function(
        function(extend(by, left.term), extend(by, right.term)), If(carry, BitVecVal(1, bits + by), 0)
    )
    result = total(ZeroExt, 0)
    overflow = total(SignExt, 1) != SignExt(1, result)
    set_flags(m, poison, cf=sign(total(ZeroExt, 1)), zf=result == 0, sf=sign(result), of=overflow)
    write(m, to, Value.of(result, poison))


@op("imul")
def _(m, it, to, *factors):
    left, right = (read(m, from_, to.size) for from_ in (to, *factors)[-2:])
    set_flags(m, True, cf=None, zf=None, sf=None, of=None)
    write(m, to, Value.of(left.term * right.term, (left + right).poison))


@op("not")
def _(m, it, to):
    value = read(m, to)
    write(m, to, Value.of(~value.term, value.poison))


@op("andn", "bmi")
def _(m, it, to, left, right):
    left, right = read(m, left), read(m, right)
    result, poison = ~left.term & right.term, (left + right).poison
    set_flags(m, poison, cf=False, of=False, zf=result == 0, sf=sign(result))
    write(m, to, Value.of(result, poison))


@op("bextr", "bmi")
def _(m, it, to, from_, control):
    value, control, bits = read(m, from_), read(m, control)[:2], 8 * to.size
    start, count = (ZeroExt(bits - 8, a) for a in control.lanes(1))
    result, poison = LShR(value.term, start) & ~(BitVecVal(-1, bits) << count), (value + control).poison
    set_flags(m, poison, cf=False, of=False, zf=result == 0, sf=None)
    write(m, to, Value.of(result, poison))


@op("and or xor test")
def _(m, it, to, from_):
    left, right = read(m, to), read(m, from_, to.size)
    a, b, poison = left.term, right.term, (left + right).poison
    result = a | b if it.mnemonic == "or" else a ^ b if it.mnemonic == "xor" else a & b
    if it.mnemonic == "xor" and to == from_:
        poison = False
    set_flags(m, poison, cf=False, of=False, zf=result == 0, sf=sign(result))
    if it.mnemonic != "test":
        write(m, to, Value.of(result, poison))


SHIFTS = {"shl": lambda a, by: a << by, "shr": LShR, "sar": lambda a, by: a >> by}


@op("shl shr sar")
def _(m, it, to, count):
    value, bits = read(m, to), 8 * to.size
    count = count.value % max(bits, 32)
    if not 0 < count < bits:
        raise NotImplementedError(it.text)
    result = SHIFTS[it.mnemonic](value.term, count)
    last = bits - count if it.mnemonic == "shl" else count - 1
    set_flags(m, value.poison, cf=bit(value.term, last), of=None, zf=result == 0, sf=sign(result))
    write(m, to, Value.of(result, value.poison))


@op("shlx shrx sarx", "bmi2")
def _(m, it, to, from_, count):
    value, count = read(m, from_), read(m, count)[:1]
    by = ZeroExt(8 * to.size - 8, count.term & (8 * to.size - 1))
    write(m, to, Value.of(SHIFTS[it.mnemonic[:3]](value.term, by), (value + count).poison))


@op("rol")
def _(m, it, to, count):
    value, bits = read(m, to), 8 * to.size
    if not 0 < count.value < bits:
        raise NotImplementedError(it.text)
    set_flags(m, value.poison, cf=bit(value.term, bits - count.value), of=None)
    write(m, to, Value.of(RotateRight(value.term, bits - count.value), value.poison))


@op("tzcnt", "bmi")
def _(m, it, to, from_):
    value = read(m, from_)
    set_flags(m, value.poison, cf=value.term == 0, zf=bit(value.term, 0), of=None, sf=None)
    write(m, to, Value.of(trailing_zeros(value.term), value.poison))


@op("popcnt", "popcnt")
def _(m, it, to, from_):
    value = read(m, from_)
    set_flags(m, value.poison, cf=False, zf=value.term == 0, of=False, sf=False)
    write(m, to, Value.of(count_ones(value.term), value.poison))


@op("rorx", "bmi2")
def _(m, it, to, from_, count):
    value = read(m, from_)
    write(m, to, Value.of(RotateRight(value.term, count.value % (8 * to.size)), value.poison))


@op("bzhi", "bmi2")
def _(m, it, to, from_, count):
    value, count, bits = read(m, from_), read(m, count)[:1], 8 * to.size
    result = value.term & ~(BitVecVal(-1, bits) << ZeroExt(bits - 8, count.term))
    poison = (value + count).poison
    set_flags(m, poison, cf=UGE(count.term, bits), of=False, zf=result == 0, sf=sign(result))
    write(m, to, Value.of(result, poison))


@op("blsr", "bmi")
def _(m, it, to, from_):
    value = read(m, from_)
    result = value.term & (value.term - 1)
    set_flags(m, value.poison, cf=value.term == 0, of=False, zf=result == 0, sf=sign(result))
    write(m, to, Value.of(result, value.poison))


@op("btr")
def _(m, it, to, index):
    value, index = read(m, to), index.value % (8 * to.size)
    set_flags(m, value.poison, cf=bit(value.term, index), of=None, sf=None)
    write(m, to, Value.of(value.term & ~(1 << index), value.poison))


@op("bts")
def _(m, it, to, index):
    value, index = read(m, to), index.value % (8 * to.size)
    set_flags(m, value.poison, cf=bit(value.term, index), of=None, sf=None)
    write(m, to, Value.of(value.term | 1 << index, value.poison))


@op("lzcnt", "lzcnt")
def _(m, it, to, from_):
    value, bits = read(m, from_), 8 * to.size
    result = BitVecVal(bits, bits)
    for index in range(bits):
        result = If(bit(value.term, index), bits - 1 - index, result)
    set_flags(m, value.poison, cf=value.term == 0, zf=result == 0, of=None, sf=None)
    write(m, to, Value.of(result, value.poison))


@op(" ".join("cmov" + it for it in [*CONDITIONS, *OPPOSITES]))
def _(m, it, to, from_):
    holds, poison = condition(m, it.mnemonic[4:])
    old, new = read(m, to), read(m, from_)
    picked = known(If(holds, formula(new.poison), formula(old.poison)))
    write(m, to, Value.of(If(holds, new.term, old.term), any_of([poison, picked])))


def move_stack(m, by):
    m.set_reg("rsp", Value.of(m.regs["rsp"].term + by, m.regs["rsp"].poison))


def push(m, value):
    move_stack(m, -8)
    m.store(m.regs["rsp"], value, 1)


def call(m, return_address):
    push(m, Value.of(return_address))


def pop(m):
    value = m.load(m.regs["rsp"], 8, 1)
    move_stack(m, 8)
    return value


@op("push")
def _(m, it, from_):
    push(m, read(m, from_, 8))


@op("pop")
def _(m, it, to):
    write(m, to, pop(m))


@op(" ".join("j" + it for it in [*CONDITIONS, *OPPOSITES]))
def _(m, it, target):
    return *condition(m, it.mnemonic[1:]), m.image_address(target.value)


@op("jmp call ret")
def _(m, it, target=None):
    if it.mnemonic == "ret":
        assert target is None
        target = pop(m)
    else:
        target = Value.of(m.image_address(target.value)) if isinstance(target, Imm) else read(m, target)
    if it.mnemonic == "call":
        call(m, m.image_address(it.next))
    return BoolVal(True), target.poison, target.term


@op("vzeroupper", "avx2")
def _(m, it):
    for name in VECTORS:
        m.set_reg(name, m.regs[name][:16] + Value.zero(16))


@op("vmovdqu vmovdqa", "avx2")
def _(m, it, to, from_):
    align = to.size if it.mnemonic == "vmovdqa" else 1
    write(m, to, read(m, from_, align=align), align)


@op("vmovd vmovq", "avx2")
def _(m, it, to, from_):
    value = read(m, from_)[: {"d": 4, "q": 8}[it.mnemonic[-1]]]
    write(m, to, value + Value.zero(to.size - len(value)))


@op("vpbroadcastb vpbroadcastd vpbroadcastq vbroadcasti128", "avx2")
def _(m, it, to, from_):
    value = read(m, from_)[: {"b": 1, "d": 4, "q": 8, "8": 16}[it.mnemonic[-1]]]
    write(m, to, Value.join([value] * (to.size // len(value))))


def mask(holds, bits):
    return If(holds, BitVecVal(-1, bits), BitVecVal(0, bits))


LANEWISE = {
    "vpand": (4, lambda a, b: a & b),
    "vpandn": (4, lambda a, b: ~a & b),
    "vpor": (4, lambda a, b: a | b),
    "vpxor": (4, lambda a, b: a ^ b),
    "vpaddb": (1, lambda a, b: a + b),
    "vpaddd": (4, lambda a, b: a + b),
    "vpaddq": (8, lambda a, b: a + b),
    "vpmuludq": (8, lambda a, b: (a & 0xFFFF_FFFF) * (b & 0xFFFF_FFFF)),
    "vpcmpeqb": (1, lambda a, b: mask(a == b, 8)),
    "vpsubd": (4, lambda a, b: a - b),
    "vpmullw": (2, lambda a, b: a * b),
    "vpminsd": (4, lambda a, b: If(a < b, a, b)),
    "vpmaxsd": (4, lambda a, b: If(a > b, a, b)),
    "vpcmpeqd": (4, lambda a, b: mask(a == b, 32)),
    "vpcmpgtb": (1, lambda a, b: mask(a > b, 8)),
    "vpcmpgtd": (4, lambda a, b: mask(a > b, 32)),
    "vpcmpgtq": (8, lambda a, b: mask(a > b, 64)),
    "vpsllvd": (4, lambda a, b: a << b),
    "vpsrlvd": (4, LShR),
    "vpsrlvq": (8, LShR),
}


@op(" ".join(LANEWISE), "avx2")
def _(m, it, to, left, right):
    size, function = LANEWISE[it.mnemonic]
    is_constant = left == right and it.mnemonic in ("vpcmpeqd", "vpxor")
    pairs = zip(read(m, left).split(size), read(m, right).split(size))
    write(m, to, Value.join(Value.of(function(a.term, b.term), not is_constant and (a + b).poison) for a, b in pairs))


@op("vpsllw vpslld vpsrld", "avx2")
def _(m, it, to, from_, count):
    shift, lanes = SHIFTS["sh" + it.mnemonic[3]], read(m, from_).split({"w": 2, "d": 4}[it.mnemonic[-1]])
    write(m, to, Value.join(Value.of(shift(a.term, count.value % 256), a.poison) for a in lanes))


@op("vpabsb", "avx2")
def _(m, it, to, from_):
    write(m, to, Value.join(Value.of(If(sign(a.term), -a.term, a.term), a.poison) for a in read(m, from_).split(1)))


@op("vpsllq vpsrlq", "avx2")
def _(m, it, to, from_, count):
    shift = SHIFTS["sh" + it.mnemonic[3]]
    write(m, to, Value.join(Value.of(shift(a.term, count.value % 256), a.poison) for a in read(m, from_).split(8)))


@op("vmovshdup", "avx2")
def _(m, it, to, from_):
    write(m, to, Value.join(a[4:] + a[4:] for a in read(m, from_).split(8)))


@op("vpslldq", "avx2")
def _(m, it, to, from_, count):
    write(m, to, Value.join((Value.zero(count.value % 256) + half)[:16] for half in read(m, from_).split(16)))


@op("vpalignr", "avx2")
def _(m, it, to, high, low, count):
    pairs = zip(read(m, low).split(16), read(m, high).split(16))
    write(m, to, Value.join((a + b + Value.zero(256))[count.value % 256 :][:16] for a, b in pairs))


@op("vpshufd vshufps", "avx2")
def _(m, it, to, *operands):
    sources, order = [read(m, from_).split(16) for from_ in operands[:-1]], operands[-1].value
    halves = zip(sources[0], sources[0], sources[-1], sources[-1])
    write(m, to, Value.join(four[at].split(4)[order >> 2 * at & 3] for four in halves for at in range(4)))


@op("vpblendd", "avx2")
def _(m, it, to, left, right, picks):
    pairs = zip(read(m, left).split(4), read(m, right).split(4))
    write(m, to, Value.join(pair[picks.value >> at & 1] for at, pair in enumerate(pairs)))


@op("vpblendvb", "avx2")
def _(m, it, to, *operands):
    triples = zip(*(read(m, from_).split(1) for from_ in operands))
    write(m, to, Value.join(Value.of(If(sign(c.term), b.term, a.term), (a + b + c).poison) for a, b, c in triples))


@op("vperm2i128", "avx2")
def _(m, it, to, left, right, order):
    halves = (read(m, left) + read(m, right)).split(16)
    picks = [order.value, order.value >> 4]
    write(m, to, Value.join(Value.zero(16) if pick & 8 else halves[pick & 3] for pick in picks))


@op("vinserti128", "avx2")
def _(m, it, to, into, from_, where):
    halves = read(m, into).split(16)
    halves[where.value & 1] = read(m, from_)
    write(m, to, Value.join(halves))


def picked(index, choices):
    poison = known(select(index.term, [formula(it.poison) for it in choices]))
    return select(index.term, [it.term for it in choices]), any_of([index.poison, poison])


@op("vpermd", "avx2")
def _(m, it, to, indices, from_):
    lanes = read(m, from_).split(4)
    write(m, to, Value.join(Value.of(*picked(index[:1], lanes)) for index in read(m, indices).split(4)))


@op("vpshufb", "avx2")
def _(m, it, to, from_, indices):
    result = []
    for half, sixteen in zip(read(m, from_).split(16), read(m, indices).split(16)):
        for index in sixteen.split(1):
            byte, poison = picked(index, half.split(1))
            result.append(Value.of(If(sign(index.term), 0, byte), poison))
    write(m, to, Value.join(result))


@op("vpmovzxbd", "avx2")
def _(m, it, to, from_):
    write(m, to, Value.join(byte + Value.zero(3) for byte in read(m, from_)[: to.size // 4].split(1)))


@op("vpmovsxdq", "avx2")
def _(m, it, to, from_):
    lanes = read(m, from_)[: to.size // 2].split(4)
    write(m, to, Value.join(Value.of(SignExt(32, a.term), a.poison) for a in lanes))


@op("vpackusdw", "avx2")
def _(m, it, to, left, right):
    pairs = zip(read(m, left).split(16), read(m, right).split(16))
    lanes = Value.join(a + b for a, b in pairs).split(4)
    narrow = lambda a: If(a < 0, 0, If(a > 0xFFFF, 0xFFFF, Extract(15, 0, a)))
    write(m, to, Value.join(Value.of(narrow(a.term), a.poison) for a in lanes))


@op("vpacksswb", "avx2")
def _(m, it, to, left, right):
    pairs = zip(read(m, left).split(16), read(m, right).split(16))
    narrow = lambda a: If(a < -128, -128, If(a > 127, 127, Extract(7, 0, a)))
    write(m, to, Value.join(Value.of(narrow(a.term), a.poison) for a in Value.join(a + b for a, b in pairs).split(2)))


@op("vpmovmskb vmovmskps", "avx2")
def _(m, it, to, from_):
    value, size = read(m, from_), 1 if it.mnemonic == "vpmovmskb" else 4
    signs = concat([Extract(8 * size - 1, 8 * size - 1, a) for a in value.lanes(size)])
    write(m, to, Value.of(ZeroExt(8 * to.size - signs.size(), signs), value.poison))


def without_vex(m, it, to, from_):
    """The upper halves stay, and what is not a move takes `to` as a source, and only aligned memory."""
    is_move, upper = "mov" in it.mnemonic, {name: m.regs[name][16:] for name in VECTORS}
    if isinstance(from_, Mem) and not is_move:
        from_ = replace(from_, align=16)
    execute(m, replace(it, mnemonic="v" + it.mnemonic, operands=(to, from_) if is_move else (to, to, from_)))
    if isinstance(to, Reg) and (full := PARTS[to.name][0]) in upper:
        m.set_reg(full, m.regs[full][:16] + upper[full])


op("movdqu movdqa pcmpeqb packsswb pmovmskb")(without_vex)
op("pshufb", "ssse3")(without_vex)


SWAPS = """add sub  inc dec  and or  xor or  shl shr  shlx shrx  movzx movsx  movsxd movzx  vmovdqu vmovdqa
vpaddd vpsubd  vpand vpor  vpandn vpand  vpxor vpor  vpminsd vpmaxsd  vpcmpeqd vpcmpgtd  vpsllvd vpsrlvd
vpslld vpsrld  adc sbb  ja jae  jb jbe  jl jle  jl js  jg jge  ja jg  jb jl  jae jge""".split()
SWAPS = list(zip(SWAPS[::2], SWAPS[1::2]))


def mutants(it):
    """Descriptions, and instructions to take the place of `it`."""
    if it.mnemonic in ("nop", "prefetcht0", "prefetchw"):
        return
    yield "dropped", replace(it, mnemonic="nop", operands=())
    swaps = SWAPS + [(prefix + a, prefix + b) for a, b in OPPOSITES.items() for prefix in ("j", "cmov")]
    for a, b in swaps + [(b, a) for a, b in swaps if a not in ("movsxd", "vmovdqu")]:
        if a == it.mnemonic:
            yield b, replace(it, mnemonic=b)
    if it.flow == "branch":
        yield "jmp", replace(it, mnemonic="jmp")
    for at, operand in enumerate(() if it.flow else it.operands):
        put = lambda new: replace(it, operands=(*it.operands[:at], new, *it.operands[at + 1 :]))
        if isinstance(operand, Imm):
            for value in dict.fromkeys([operand.value + 1, operand.value - 1, operand.value * 2, operand.value // 2]):
                if value != operand.value:
                    yield f"immediate {value}", put(Imm(value))
        if isinstance(operand, Mem):
            for by in dict.fromkeys([1, -1, operand.size, -operand.size]):
                yield f"displacement {by:+}", put(replace(operand, disp=operand.disp + by))
    sources = it.operands[1:3]
    if len(sources) == 2 and all(isinstance(a, Reg) for a in sources) and len({a.size for a in sources}) == 1:
        if it.mnemonic not in ("vpaddd", "vpand", "vpor", "vpxor", "vpminsd", "vpmaxsd", "vpcmpeqd", "vpackusdw"):
            yield "sources swapped", replace(it, operands=(it.operands[0], *sources[::-1], *it.operands[3:]))


# For `difftest.py`.

HARNESS = ["harness.c"], []
FLAG_BITS = [0, 6, 7, 11]


def relocated(it, address, jump_target, data):
    """At `address`, with other targets for what is relative to it."""
    raw, code = next(_capstone.disasm(it.code, address, 1)), bytearray(it.code)
    is_relative = any(isinstance(a, Mem) and a.base == "rip" for a in it.operands)
    for applies, at, size, target in [
        (it.target is not None, raw.imm_offset, raw.imm_size, jump_target),
        (is_relative, raw.disp_offset, 4, data),
    ]:
        if applies:
            code[at : at + size] = (target - address - len(code)).to_bytes(size, "little", signed=True)
    return decode(bytes(code), address)


def pack_registers(values):
    flags = sum(bool(byte) << at for byte, at in zip(values["flags"], FLAG_BITS))
    return b"".join(values[it] for it in GPRS + VECTORS) + flags.to_bytes(8, "little")


def unpack_registers(data):
    values, at = {}, 0
    for name in GPRS + VECTORS:
        values[name], at = data[at : at + REGISTERS[name][0]], at + REGISTERS[name][0]
    flags = int.from_bytes(data[at : at + 8], "little")
    return values | {"flags": bytes(flags >> it & 1 for it in FLAG_BITS)}
