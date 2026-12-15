"""What AArch64 instructions do. `difftest.py` compares each with QEMU, or the processor."""

import platform
import re
from dataclasses import dataclass, replace
from functools import reduce

import capstone
from z3 import And, BitVecVal, BoolVal, Extract, If, LShR, Not, RotateRight, SignExt, UGE, UGT, ULT, ZeroExt

from .values import Value, any_of, concat, formula, known, select

GPRS = [f"x{index}" for index in range(31)] + ["sp"]
VECTORS = [f"v{index}" for index in range(32)]
# With their sizes, and those of the cells in which they are forgotten.
REGISTERS = {it: (8, 8) for it in GPRS} | {it: (16, 4) for it in VECTORS} | {"flags": (4, 1)}
# A byte for each, which is 0 or not.
FLAGS = "nzcv"
STACK_POINTER, STACK_ALIGN = "sp", 16
ARGUMENTS = GPRS[:8]
# The upper halves of the vector registers would not have to be.
CALLEE_SAVED = GPRS[18:30] + ["sp"] + VECTORS[8:16]

SIZES = {"b": 1, "h": 2, "s": 4, "d": 8, "q": 16}
PARTS = {it: (it, 0, size) for it, (size, _) in REGISTERS.items()}
PARTS |= {"w" + it[1:]: (it, 0, 4) for it in GPRS[:31]}
PARTS |= {kind + it[1:]: (it, 0, size) for it in VECTORS for kind, size in SIZES.items()}
PARTS |= {"cc": PARTS["flags"], "fp": PARTS["x29"], "lr": PARTS["x30"]}


@dataclass(frozen=True)
class Reg:
    """Shifted or extended, if it has a `modifier`."""

    name: str
    modifier: str | None = None
    amount: int = 0

    @property
    def size(self):
        return {"wzr": 4, "xzr": 8}.get(self.name) or PARTS[self.name][2]


@dataclass(frozen=True)
class Vec:
    """`size` bytes from `start` on in each of the registers."""

    names: tuple
    lane: int
    size: int
    start: int = 0
    is_element: bool = False


@dataclass(frozen=True)
class Imm:
    value: int


@dataclass(frozen=True)
class Word:
    text: str


@dataclass(frozen=True)
class Mem:
    base: str
    index: Reg | None
    disp: int
    # What is added to the base afterwards.
    update: int


@dataclass(frozen=True)
class Instruction:
    address: int
    code: bytes
    text: str
    mnemonic: str
    operands: tuple

    @property
    def next(self):
        return self.address + 4

    @property
    def flow(self):
        is_branch = self.mnemonic[:2] == "b." or self.mnemonic in ("cbz", "cbnz", "tbz", "tbnz")
        kinds = {"b": "jump", "br": "jump", "bl": "call", "blr": "call", "ret": "return"}
        return "branch" if is_branch else kinds.get(self.mnemonic)

    @property
    def target(self):
        is_direct = self.flow and self.operands and isinstance(self.operands[-1], Imm)
        return self.operands[-1].value if is_direct else None


def parse(text):
    operands = []
    for part in re.findall(r"\[.*?\]!?|\{.*?\}|[^,\s][^,]*", text):
        last = operands[-1] if operands else None
        if modifier := re.fullmatch(r"(ls[lr]|asr|ror|[su]xt[bhwx])(?: #(\w+))?", part):
            amount = int(modifier[2] or "0", 0)
            assert isinstance(last, Reg) or modifier[1] == "lsl"
            operands[-1] = Reg(last.name, modifier[1], amount) if isinstance(last, Reg) else Imm(last.value << amount)
        elif part[0] == "#":
            value = int(part[1:], 0) if part.strip("#0") else 0
            operands += [replace(operands.pop(), update=value) if isinstance(last, Mem) else Imm(value)]
        elif part[0] == "[":
            base, offset = (*parse(part.strip("[]!")), Imm(0))[:2]
            index, disp = (None, offset.value) if isinstance(offset, Imm) else (offset, 0)
            operands.append(Mem(base.name, index, disp, disp if part[-1] == "!" else 0))
        elif part[0] == "{":
            listed = parse(part[1:-1])
            operands.append(replace(listed[0], names=tuple(it.names[0] for it in listed)))
        elif vector := re.fullmatch(r"(v\d+)\.(\d+)([bhsd])", part):
            operands.append(Vec((vector[1],), SIZES[vector[3]], int(vector[2]) * SIZES[vector[3]]))
        elif element := re.fullmatch(r"(v\d+)\.([bhsd])\[(\w+)\]", part):
            size = SIZES[element[2]]
            operands.append(Vec((element[1],), size, size, size * int(element[3], 0), True))
        else:
            operands.append(Reg(part) if part in PARTS or part[1:] == "zr" else Word(part))
    return tuple(operands)


_capstone = capstone.Cs(capstone.CS_ARCH_ARM64, capstone.CS_MODE_ARM)


def decode(code, address):
    it = next(_capstone.disasm(code[:4], address, 1))
    return Instruction(address, bytes(it.bytes), f"{it.mnemonic} {it.op_str}".strip(), it.mnemonic, parse(it.op_str))


SHIFTS = {"lsl": lambda a, by: a << by, "lsr": LShR, "asr": lambda a, by: a >> by, "ror": RotateRight}


def extended(value, size, is_signed):
    if is_signed:
        return Value.of(SignExt(8 * (size - len(value)), value.term), value.poison)
    return value + Value.zero(size - len(value))


def read(m, op, size=None):
    if isinstance(op, Imm):
        return Value.of(BitVecVal(op.value, 8 * size))
    if isinstance(op, Vec):
        return Value.join(m.regs[it][op.start : op.start + op.size] for it in op.names)
    value = Value.zero(op.size) if op.name[1:] == "zr" else m.regs[PARTS[op.name][0]][: op.size]
    if op.modifier and op.modifier not in SHIFTS:
        value = extended(value[: {"b": 1, "h": 2, "w": 4, "x": 8}[op.modifier[3]]], size, op.modifier[0] == "s")
    if op.amount:
        value = Value.of(SHIFTS.get(op.modifier, SHIFTS["lsl"])(value.term, op.amount), value.poison)
    return value


def write(m, op, value):
    assert len(value) == op.size
    if isinstance(op, Vec) and op.is_element:
        old = m.regs[op.names[0]]
        m.set_reg(op.names[0], old[: op.start] + value + old[op.start + op.size :])
    elif isinstance(op, Vec) or op.name[1:] != "zr":
        full = op.names[0] if isinstance(op, Vec) else PARTS[op.name][0]
        m.set_reg(full, value + Value.zero(REGISTERS[full][0] - op.size))


def flag(holds):
    return If(holds, BitVecVal(1, 8), BitVecVal(0, 8))


def flags_of(result, zero, carry, overflow):
    return [flag(it) for it in (result < 0, zero, carry, overflow)]


def set_flags(m, flags, poison):
    m.set_reg("flags", Value.join(Value.of(it, poison) for it in flags))


CONDITIONS = {
    "eq": ("z", lambda z: z),
    "hs": ("c", lambda c: c),
    "mi": ("n", lambda n: n),
    "vs": ("v", lambda v: v),
    "hi": ("cz", lambda c, z: And(c, Not(z))),
    "ge": ("nv", lambda n, v: n == v),
    "gt": ("znv", lambda z, n, v: And(Not(z), n == v)),
}
OPPOSITES = {"ne": "eq", "lo": "hs", "pl": "mi", "vc": "vs", "ls": "hi", "lt": "ge", "le": "gt"}


def condition(m, name):
    names, holds = CONDITIONS[OPPOSITES.get(name, name)]
    flags = [m.regs["flags"].split(1)[FLAGS.index(it)] for it in names]
    value = holds(*(it.term != 0 for it in flags))
    return Not(value) if name in OPPOSITES else value, Value.join(flags).poison


SCALAR, VECTOR = {}, {}


def op(names, table=SCALAR):
    return lambda function: table.update(dict.fromkeys(names.split(), function))


def feature_of(it):
    return None


def execute(m, it):
    """Returns `(condition, poison, target)` for what may jump."""
    table = VECTOR if any(isinstance(a, Vec) for a in it.operands) else SCALAR
    if it.mnemonic not in table:
        raise NotImplementedError(f"no semantics for `{it.text}`")
    return table[it.mnemonic](m, it, *it.operands)


@op("nop prfm bti")
def _(m, it, *operands):
    pass


@op("mov fmov")
def _(m, it, to, from_):
    assert it.mnemonic == "mov" or isinstance(from_, Reg)
    write(m, to, read(m, from_, to.size))


@op("mvn neg")
def _(m, it, to, from_):
    value = read(m, from_)
    write(m, to, Value.of(~value.term if it.mnemonic == "mvn" else -value.term, value.poison))


@op("adr")
def _(m, it, to, address):
    write(m, to, Value.of(m.image_address(address.value)))


def arithmetic(name, a, b):
    """The result and the flags."""
    if name in ("add", "cmn"):
        result = a + b
        return result, flags_of(result, result == 0, ULT(result, a), And((a < 0) == (b < 0), (result < 0) != (a < 0)))
    if name in ("sub", "cmp"):
        result = a - b
        return result, flags_of(result, a == b, UGE(a, b), And((a < 0) != (b < 0), (result < 0) != (a < 0)))
    result = {"and": a & b, "tst": a & b, "orr": a | b, "eor": a ^ b, "bic": a & ~b}[name]
    return result, flags_of(result, result == 0, False, False)


@op("add adds sub subs and ands orr eor bic cmp cmn tst")
def _(m, it, *operands):
    left, right = (read(m, a, operands[0].size) for a in operands[-2:])
    result, flags = arithmetic(it.mnemonic[:3], left.term, right.term)
    if len(operands) == 2 or it.mnemonic[3:]:
        set_flags(m, flags, (left + right).poison)
    if len(operands) == 3:
        write(m, operands[0], Value.of(result, (left + right).poison))


@op("ccmp ccmn")
def _(m, it, left, right, otherwise, when):
    (holds, poison), left, right = condition(m, when.text), read(m, left), read(m, right, left.size)
    flags = arithmetic(it.mnemonic[1:], left.term, right.term)[1]
    flags = [If(holds, a, otherwise.value >> 3 - at & 1) for at, a in enumerate(flags)]
    set_flags(m, flags, any_of([poison, (left + right).poison]))


@op("csel")
def _(m, it, to, first, second, when):
    (holds, poison), first, second = condition(m, when.text), read(m, first), read(m, second)
    picked = known(If(holds, formula(first.poison), formula(second.poison)))
    write(m, to, Value.of(If(holds, first.term, second.term), any_of([poison, picked])))


@op("sbc")
def _(m, it, to, left, right):
    (carry, poison), left, right = condition(m, "hs"), read(m, left), read(m, right)
    difference = left.term - right.term
    write(m, to, Value.of(If(carry, difference, difference - 1), any_of([poison, (left + right).poison])))


@op("madd mul")
def _(m, it, to, *sources):
    values = [read(m, a) for a in sources] + [Value.zero(to.size)]
    write(m, to, Value.of(values[0].term * values[1].term + values[2].term, Value.join(values).poison))


@op("lsl lsr asr")
def _(m, it, to, from_, count):
    value, count = read(m, from_), read(m, count, to.size)[:1]
    by = ZeroExt(8 * to.size - 8, count.term & (8 * to.size - 1))
    write(m, to, Value.of(SHIFTS[it.mnemonic](value.term, by), (value + count).poison))


@op("ubfx bfxil")
def _(m, it, to, from_, start, count):
    value, rest, bits = read(m, from_), read(m, to) if it.mnemonic == "bfxil" else Value.zero(to.size), 8 * to.size
    if not (0 <= start.value and 0 < count.value < bits and start.value + count.value <= bits):
        raise NotImplementedError(it.text)
    field = Extract(start.value + count.value - 1, start.value, value.term)
    used = value[start.value // 8 : (start.value + count.value + 7) // 8]
    write(m, to, Value.of(concat([field, Extract(bits - 1, count.value, rest.term)]), (used + rest).poison))


@op("ldr ldur ldp ldrb ldurb ldrh ldurh ldrsw ldpsw str stur stp strb sturb strh sturh")
def _(m, it, *operands):
    *registers, where = operands
    size = {"b": 1, "h": 2, "w": 4}.get(it.mnemonic[-1], registers[0].size)
    base, index = m.regs[where.base], read(m, where.index, 8) if where.index else Value.zero(8)
    address = Value.of(base.term + index.term + where.disp, (base + index).poison)
    values = Value.join(read(m, a)[:size] for a in registers)
    # The stack has to have grown for a store, and must not have shrunk for a load.
    if it.mnemonic[0] == "l":
        values = m.load(address, len(values), 1)
    if where.update:
        m.set_reg(where.base, Value.of(base.term + where.update, base.poison))
    if it.mnemonic[0] == "s":
        return m.store(address, values, 1)
    for register, value in zip(registers, values.split(size)):
        write(m, register, extended(value, register.size, it.mnemonic[-1] == "w"))


def call(m, return_address):
    m.set_reg("x30", Value.of(return_address))


@op("b bl br blr ret")
def _(m, it, target=Reg("x30")):
    target = Value.of(m.image_address(target.value)) if isinstance(target, Imm) else read(m, target)
    if it.flow == "call":
        call(m, m.image_address(it.next))
    return BoolVal(True), target.poison, target.term


@op(" ".join("b." + it for it in [*CONDITIONS, *OPPOSITES]))
def _(m, it, target):
    return *condition(m, it.mnemonic[2:]), m.image_address(target.value)


@op("cbz cbnz tbz tbnz")
def _(m, it, register, *operands):
    value = read(m, register)
    term = Extract(operands[0].value, operands[0].value, value.term) if it.mnemonic[0] == "t" else value.term
    return term != 0 if "n" in it.mnemonic else term == 0, value.poison, m.image_address(it.target)


@op("mov", VECTOR)
def _(m, it, to, from_):
    write(m, to, read(m, from_)[: to.size])


@op("dup movi", VECTOR)
def _(m, it, to, from_):
    write(m, to, Value.join([read(m, from_, to.lane)[: to.lane]] * (to.size // to.lane)))


def mask(holds, like):
    return If(holds, BitVecVal(-1, like.size()), BitVecVal(0, like.size()))


def shifted_either_way(a, by):
    by = SignExt(a.size() - 8, Extract(7, 0, by))
    return If(by < 0, LShR(a, -by), a << by)


LANEWISE = {
    "add": lambda a, b: a + b,
    "sub": lambda a, b: a - b,
    "neg": lambda a: -a,
    "and": lambda a, b: a & b,
    "bic": lambda a, b: a & ~b,
    "orr": lambda a, b: a | b,
    "eor": lambda a, b: a ^ b,
    "cmeq": lambda a, b: mask(a == b, a),
    "cmgt": lambda a, b: mask(a > b, a),
    "cmge": lambda a, b: mask(a >= b, a),
    "cmhi": lambda a, b: mask(UGT(a, b), a),
    "smin": lambda a, b: If(a < b, a, b),
    "smax": lambda a, b: If(a > b, a, b),
    "umax": lambda a, b: If(UGT(a, b), a, b),
    "uqsub": lambda a, b: If(ULT(a, b), 0, a - b),
    "shl": lambda a, b: a << b,
    "ushr": LShR,
    "sshr": lambda a, b: a >> b,
    "ushl": shifted_either_way,
    "usra": lambda old, a, b: old + LShR(a, b),
    "bit": lambda old, a, b: a & b | old & ~b,
}


@op(" ".join(LANEWISE), VECTOR)
def _(m, it, to, *sources):
    if it.mnemonic in ("usra", "bit") or isinstance(sources[0], Imm):
        sources = (to, *sources)
    # Bytes are only a manner of speaking for these.
    lane = 4 if to.lane == 1 and it.mnemonic in ("and", "bic", "orr", "eor", "bit") else to.lane
    values = [[read(m, a, lane)] * 16 if isinstance(a, Imm) else read(m, a).split(lane) for a in sources]
    function = LANEWISE[it.mnemonic]
    write(m, to, Value.join(Value.of(function(*(a.term for a in s)), Value.join(s).poison) for s in zip(*values)))


@op("addv umaxv", VECTOR)
def _(m, it, to, from_):
    value = read(m, from_)
    write(m, to, Value.of(reduce(LANEWISE[it.mnemonic[:-1]], value.lanes(from_.lane)), value.poison))


@op("ext", VECTOR)
def _(m, it, to, low, high, count):
    write(m, to, (read(m, low) + read(m, high))[count.value % to.size :][: to.size])


@op("uzp1 uzp2", VECTOR)
def _(m, it, to, low, high):
    write(m, to, Value.join((read(m, low) + read(m, high)).split(to.lane)[it.mnemonic == "uzp2" :: 2]))


@op("trn1 trn2", VECTOR)
def _(m, it, to, *sources):
    pairs = zip(*(read(m, a).split(to.lane)[it.mnemonic == "trn2" :: 2] for a in sources))
    write(m, to, Value.join(a + b for a, b in pairs))


@op("tbl", VECTOR)
def _(m, it, to, table, indices):
    table, result = read(m, table).split(1), []
    for index in read(m, indices).split(1):
        byte = If(ULT(index.term, len(table)), select(index.term, [a.term for a in table]), 0)
        poison = known(select(index.term, [formula(a.poison) for a in table]))
        result.append(Value.of(byte, any_of([index.poison, poison])))
    write(m, to, Value.join(result))


SWAPS = """add sub  adds subs  and orr  eor orr  bic and  lsl lsr  shl ushr  ushr sshr  smin smax  cmgt cmge  cmeq cmgt
uzp1 uzp2  trn1 trn2  uqsub sub  cbz cbnz  tbz tbnz  ldrb ldrh  strb strh  bfxil ubfx  addv umaxv
hi hs  lo ls  lt le  lt mi  gt ge  hi gt  lo lt  hs ge""".split()
SWAPS = list(zip(SWAPS[::2], SWAPS[1::2])) + list(OPPOSITES.items())


def mutants(it):
    """Descriptions, and instructions to take the place of `it`."""
    if it.mnemonic in ("nop", "prfm", "bti"):
        return
    yield "dropped", replace(it, mnemonic="nop", operands=())
    others = lambda name: [b for a, b in SWAPS + [pair[::-1] for pair in SWAPS] if a == name]
    near = lambda value: [a for a in dict.fromkeys([value + 1, value - 1, value * 2, value // 2]) if a != value]
    table = VECTOR if any(isinstance(a, Vec) for a in it.operands) else SCALAR
    for name in others(it.mnemonic) + ["b." + a for a in others(it.mnemonic[2:]) if it.flow]:
        if name in table:
            yield name, replace(it, mnemonic=name)
    if it.flow == "branch":
        yield "b", replace(it, mnemonic="b", operands=it.operands[-1:])
    for at, operand in enumerate(it.operands[:-1] if it.flow else it.operands):
        put = lambda new: replace(it, operands=(*it.operands[:at], new, *it.operands[at + 1 :]))
        if isinstance(operand, Imm):
            limit = 8 * it.operands[0].size if it.flow else float("inf")
            yield from ((f"immediate {a}", put(Imm(a))) for a in near(operand.value) if a < limit)
        if isinstance(operand, Word):
            yield from ((a, put(Word(a))) for a in others(operand.text))
        if isinstance(operand, Reg) and operand.amount:
            yield from ((f"shift {a}", put(replace(operand, amount=a))) for a in near(operand.amount)[:2])
        if isinstance(operand, Mem):
            for by in dict.fromkeys([1, -1, it.operands[0].size, -it.operands[0].size]):
                yield f"displacement {by:+}", put(replace(operand, disp=operand.disp + by))
            for by in (1, -1) if operand.update else ():
                yield f"update {by:+}", put(replace(operand, update=operand.update + by))
    at = 0 if it.mnemonic in ("cmp", "ccmp", "ldp", "stp") else 1
    pair = it.operands[at : at + 2]
    is_plain = lambda a: isinstance(a, Vec) and len(a.names) == 1 or isinstance(a, Reg) and not a.modifier
    if len(set(pair)) == 2 and all(map(is_plain, pair)) and pair[0].size == pair[1].size:
        if it.mnemonic not in ("add", "adds", "and", "orr", "eor", "smin", "smax", "umax", "cmeq", "madd", "mul"):
            yield "swapped", replace(it, operands=(*it.operands[:at], *pair[::-1], *it.operands[at + 2 :]))


# For `difftest.py`.

NEAR_THE_CODE = "-Wl,--image-base=0xC000000,--defsym=code=0x10000000"
HARNESS = (
    ["harness.c", "--target=aarch64-linux-gnu", "-fuse-ld=lld", "-static", NEAR_THE_CODE],
    [] if platform.machine() == "aarch64" else ["qemu-aarch64"],
)


def relocated(it, address, jump_target, data):
    """At `address`, with other targets for what is relative to it."""
    word = int.from_bytes(it.code, "little")
    if it.mnemonic == "adr":
        distance = data - address
        word = word & 0x9F00_001F | (distance & 3) << 29 | (distance >> 2 & 0x7FFFF) << 5
    elif it.target is not None:
        start, bits = (0, 26) if it.flow != "branch" else (5, 14) if it.mnemonic[0] == "t" else (5, 19)
        word = word & ~((1 << bits) - 1 << start) | (jump_target - address) // 4 % (1 << bits) << start
    return decode(word.to_bytes(4, "little"), address)


def pack_registers(values):
    flags = sum(bool(byte) << 31 - at for at, byte in enumerate(values["flags"]))
    return b"".join(values[it] for it in GPRS + VECTORS) + flags.to_bytes(8, "little")


def unpack_registers(data):
    values, at = {}, 0
    for name in GPRS + VECTORS:
        values[name], at = data[at : at + REGISTERS[name][0]], at + REGISTERS[name][0]
    flags = int.from_bytes(data[at : at + 8], "little")
    return values | {"flags": bytes(flags >> 31 - at & 1 for at in range(4))}
