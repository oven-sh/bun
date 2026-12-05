"""Runs the x64 machine code for an `asm` statement in the middle of LLVM IR, as if it were a function."""

import re

from z3 import BitVecVal

from .. import difftest, x64
from ..build import clang_image
from ..values import Value
from .build import CLANG_FLAGS, CPUS
from .parse import Function, Instruction, Operand, plain
from .semantics import undefined, wrapped
from .state import Frame


class Machine:
    def __init__(self, state, clobbers):
        self.state, self.regs, self.clobbers = state, state.frame.values, clobbers
        self.load, self.fresh = state.load, state.fresh

    def set_reg(self, name, value):
        self.state.require(f"{name} is declared as changed", name in self.clobbers)
        self.regs[name] = value

    def store(self, address, value, align):
        self.state.require("memory is declared as changed", "memory" in self.clobbers)
        self.state.store(address, value, align)

    def image_address(self, address):
        return BitVecVal(address, 64)


class Block(Function):
    """With the registers that the compiler has allocated."""

    module, location, attributes, variables = None, None, {}, {}

    def __init__(self, source, function, detected=()):
        """`function` is a part of the symbol. `detected` are features that the processor has on top of its own."""
        self.name = self.source_name = f"asm {function}"
        image = clang_image("x64", source, CPUS["x64"], *CLANG_FLAGS)
        [self.code] = [it for it in image.blocks if function in it.function and it.end - it.start > 8]
        self.code.features.update(detected)
        self.registers = [it.replace("%", "") for it in self.code.operands]
        self.clobbers = {x64.PARTS.get(it.strip("%"), [it])[0] for it in self.code.clobbers}
        labels = {address: name for name, address in self.code.labels.items()}
        self.entry, self.blocks, address = "start", {"start": []}, self.code.start
        block = self.blocks["start"]
        while address < self.code.end:
            if address in labels:
                block += [Instruction("br", "", detail=[labels[address]])] * (not block or block[-1].opcode != "br")
                block = self.blocks[labels[address]] = []
            it = x64.decode(image.read(address, min(16, self.code.end - address)), address)
            block.append(Instruction("machine", it.text, "jumps", detail=it))
            if it.flow:
                assert it.flow == "branch"
                ways = [labels[it.target], labels.setdefault(it.next, hex(it.next))]
                block.append(Instruction("br", "", operands=[Operand(plain("i1"), "local", "jumps")], detail=ways))
            address = it.next
        block = self.blocks.setdefault(labels[address], []) if address in labels else block
        block += [
            Instruction("machine", "", "result"),
            Instruction("ret", "", operands=[Operand(None, "local", "result")]),
        ]

    def enter(self, state, call, values):
        self.type, constraints = call.type, call.detail.value[1].split(",")
        registers = {name: undefined(size) for name, (size, _) in x64.REGISTERS.items()}
        inputs = [(a, b) for a, b in zip(constraints, self.registers, strict=True) if a[0] not in "=~"]
        for (constraint, register), value in zip(inputs, values, strict=True):
            if constraint == "*m":
                displacement, register = re.fullmatch(r"(-?\d+)\((\w+)\)", register).groups()
                value = state.point(state.moved(state.pointer(value.term), -int(displacement)))
            if constraint != "i":
                name = x64.PARTS[register][0]
                state.require(f"{name} has one input", registers[name].poison is True)
                registers[name] = value + registers[name][len(value) :]
        state.frames.append(Frame(self, registers))
        state.seen.add((self, self.entry))
        return state

    def operands(self, state):
        """The results."""
        return [state.frame.values[it].term for it in self.registers[: len(self.type.fields)]]

    def execute(self, state, it):
        if it is None:
            result = undefined(self.type.size)
            for index, (name, field) in enumerate(zip(self.registers, self.type.fields)):
                at = self.type.member(index)[0]
                result.bytes[at : at + field.size] = state.frame.values[x64.PARTS[name][0]].bytes[: field.size]
            return result
        feature = x64.feature_of(it)
        state.require(f"{feature} is enabled", not feature or feature in self.code.features)
        jump = x64.execute(Machine(state, self.clobbers), it)
        return wrapped(*jump[:2]) if jump else Value([])

    def differences(self, parallel):
        code = {it.detail.code: it.detail for block in self.blocks.values() for it in block if it.text}
        harness = difftest.build_harness(x64)
        results = parallel(lambda it: difftest.difference(x64, harness, it, 200), list(code.values()), True)
        return (f"{it.text}: {difference}" for it, difference in results if difference)
