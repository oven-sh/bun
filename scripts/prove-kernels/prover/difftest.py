"""Compares the semantics of instructions with what a processor does, and checks how they pass on poison."""

import random
import struct
import subprocess
from pathlib import Path

import z3
from z3 import BitVec, BitVecVal, Bool

from .build import BUILD, run
from .solve import check
from .values import Value, formula, variables

# As in the harness.
CODE, DATA, PAGE, EDGE = 0x1000_0000, 0x1000_2000, 4096, 128
JUMP_TARGET = CODE + 64


class Machine:
    """With a variable for each register and load."""

    def __init__(self, isa, instruction, has_poison=False, prefix=""):
        """With a prefix, what has poison is something else than without."""
        self.prefix, self.has_poison = prefix, has_poison
        self.inputs, self.accesses = {}, []
        self.regs = {name: self.input(name, size) for name, (size, _) in isa.REGISTERS.items()}
        self.jump = isa.execute(self, instruction)

    def input(self, name, size):
        poisons = [self.has_poison and Bool(f"{name}.{at}.poison") for at in range(size)]
        self.inputs[name] = Value.of(BitVec(name, 8 * size), poisons)
        if self.prefix:
            pairs = zip(self.inputs[name].split(1), Value.of(BitVec(self.prefix + name, 8 * size)).lanes(1))
            self.inputs[name] = Value.join(Value.of(z3.If(a.poison, b, a.term), a.poison) for a, b in pairs)
        return self.inputs[name]

    def fresh(self, what, bits):
        return BitVec(f"{self.prefix}undefined.{what}", bits)

    def set_reg(self, name, value):
        self.regs[name] = value

    def image_address(self, address):
        return BitVecVal(address, 64)

    def load(self, address, size, align):
        self.accesses.append((address, self.input(f"load{len(self.accesses)}", size), align, False))
        return self.accesses[-1][1]

    def store(self, address, value, align):
        self.accesses.append((address, value, align, True))

    def outputs(self):
        values = [it for name, it in self.regs.items() if it is not self.inputs[name]]
        values += [it[0] + it[1] for it in self.accesses]
        if self.jump:
            holds, poison, target = self.jump
            values.append(Value.of(z3.If(holds, target, 0), poison))
        return Value.join(values)


def leaks_poison(isa, instruction):
    """Whether a result without poison may depend on an input that has it."""
    pairs = zip(*(Machine(isa, instruction, True, prefix).outputs().split(1) for prefix in ("", "other.")))
    return any(check([z3.Not(formula(a.poison)), a.term != b.term])[0] != "unsat" for a, b in pairs)


def random_bytes(rng, size, pool):
    """With a bias towards edges."""
    lane = min(size, rng.choice([1, 2, 4, 8]))
    bits = 8 * lane
    kinds = [
        lambda: rng.getrandbits(bits),
        lambda: rng.randrange(-4, 70),
        lambda: (1 << rng.randrange(bits + 1)) + rng.randrange(-2, 3),
        lambda: rng.choice(pool) * rng.choice([1, -1]) + rng.randrange(-1, 2),
    ]
    return b"".join((rng.choice(kinds)() % (1 << bits)).to_bytes(lane, "little") for _ in range(size // lane))


class Evaluation:
    def __init__(self, machine, values):
        self.machine, self.model = machine, z3.Model()
        for name, value in values.items():
            self.set(name, value)

    def set(self, name, value):
        term = self.machine.inputs[name].term
        self.model.update_value(term, BitVecVal(int.from_bytes(value, "little"), term.size()))

    def number(self, term):
        return self.model.eval(term, model_completion=True).as_long()


def place(rng, size, align, taken):
    """Where an access may go: at either edge of the page, or near it."""
    start = DATA + PAGE - EDGE if rng.getrandbits(1) else DATA
    if taken:
        start = DATA if taken[0] >= DATA + EDGE else DATA + PAGE - EDGE
    return start + rng.choice([0, EDGE - size, rng.randrange(EDGE - size + 1) // align * align])


def case(rng, isa, instruction, machine):
    """The record for the harness, and the one that it should return. `None` if the addresses do not work out."""
    constants = [getattr(it, "value", 0) for it in instruction.operands]
    pool = [rng.getrandbits(64), rng.getrandbits(64), *constants]
    values = {name: random_bytes(rng, size, pool) for name, (size, _) in isa.REGISTERS.items()}
    values["flags"] = bytes(it & 1 for it in values["flags"])
    memory = bytearray(random_bytes(rng, 2 * EDGE, pool))
    now, addresses = Evaluation(machine, values), []

    def aim(term, target):
        """By changing a register that counts once."""
        for name in sorted(variables(term)):
            old = values[name]
            new = (int.from_bytes(old, "little") + target - now.number(term)) % (1 << 64)
            values[name] = new.to_bytes(8, "little")
            now.set(name, values[name])
            if now.number(term) == target:
                return
            values[name] = old
            now.set(name, old)

    distinct = {address.term.get_id(): (address.term, len(it), align) for address, it, align, _ in machine.accesses}
    for address, size, align in distinct.values():
        addresses.append(place(rng, size, align, addresses))
        aim(address, addresses[-1])
    target = variables(machine.jump[2]) if machine.jump else set()
    if target and target <= values.keys():
        aim(machine.jump[2], JUMP_TARGET)

    def span(address, size):
        offset = now.number(address.term) - DATA
        is_near = 0 <= offset <= EDGE - size or PAGE - EDGE <= offset <= PAGE - size
        return slice(offset % (2 * EDGE), offset % (2 * EDGE) + size) if is_near else None

    spans = [span(address, len(it)) for address, it, _, _ in machine.accesses]
    if None in spans:
        return None
    for index, (at, (_, _, _, is_store)) in enumerate(zip(spans, machine.accesses)):
        if f"load{index}" in target:
            memory[at] = JUMP_TARGET.to_bytes(8, "little")
        if not is_store:
            now.set(f"load{index}", memory[at])
    record = isa.pack_registers(values) + struct.pack("<QQ16s", len(instruction.code), 0, instruction.code) + memory
    for at, (_, value, _, is_store) in zip(spans, machine.accesses):
        if is_store:
            memory[at] = now.number(value.term).to_bytes(len(value), "little")
    for name, value in machine.regs.items():
        if value is not machine.inputs[name]:
            values[name] = now.number(value.term).to_bytes(len(value), "little")
    jumps = bool(machine.jump) and now.number(z3.If(machine.jump[0], machine.jump[2], 0)) == JUMP_TARGET
    return record, (values, jumps, bytes(memory))


def build_harness(isa):
    (source, *flags), emulator = isa.HARNESS
    program = BUILD / isa.__name__
    run("clang", "-O1", *flags, Path(__file__).parent / source, "-o", program)
    return [*emulator, program]


def difference(isa, harness, instruction, count):
    """A description of the first that shows."""
    rng, cases = random.Random(instruction.code), []
    probe = Machine(isa, instruction).accesses
    for _ in range(4):
        data = place(rng, len(probe[0][1]), probe[0][2], []) if probe else DATA
        moved = isa.relocated(instruction, CODE, JUMP_TARGET, data)
        machine = Machine(isa, moved)
        cases += filter(None, (case(rng, isa, moved, machine) for _ in range(count // 4)))
    if len(cases) < count // 2:
        return "too few cases"
    size = len(cases[0][0])
    results = subprocess.run(harness, input=b"".join(it[0] for it in cases), capture_output=True, check=True).stdout
    for index, (record, (values, jumps, memory)) in enumerate(cases):
        result = results[index * size : (index + 1) * size]
        outcome = struct.unpack_from("<Q", result, size - 2 * EDGE - 24)[0]
        wrong = ["flow"] * (outcome != jumps) + ["memory"] * (result[-2 * EDGE :] != memory)
        for name, actual in isa.unpack_registers(result).items():
            if any(a != b and not poison for a, b, poison in zip(actual, values[name], machine.regs[name].poisons)):
                wrong.append(f"{name} is {actual[::-1].hex()}, not {values[name][::-1].hex()}")
        if wrong:
            return f"{wrong} from {record.hex()}"
    return "poison leaks" if leaks_poison(isa, instruction) else None
