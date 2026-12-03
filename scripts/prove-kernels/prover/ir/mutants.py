"""Small changes to instructions."""

from dataclasses import replace

from .. import x64

OPCODES = {"add": "sub", "sub": "add", "shl": "lshr", "lshr": "shl", "and": "or", "or": "and", "xor": "or"}
OPCODES |= {"mul": "add", "udiv": "mul", "urem": "udiv", "zext": "sext", "sext": "zext"}
PREDICATES = {"eq": "ne", "ne": "eq", "lt": "le", "le": "lt", "gt": "ge", "ge": "gt"}
INTRINSICS = {"min": "max", "max": "min"}


def mutants(it):
    """Descriptions and instructions."""
    if it.opcode == "machine" and it.detail:
        yield from ((how, replace(it, detail=new)) for how, new in x64.mutants(it.detail) if new.flow == it.detail.flow)
    if any(text in it.text for text in [".dbg.spill", "@llvm.expect", "@llvm.prefetch", "!tbaa.struct", "%cleanup."]):
        return
    if it.opcode in OPCODES and it.type.lane.bits > 1:
        yield f"as {OPCODES[it.opcode]}", replace(it, opcode=OPCODES[it.opcode], flags=frozenset())
    if it.opcode == "icmp":
        yield f"as {PREDICATES[it.detail[-2:]]}", replace(it, detail=it.detail[:-2] + PREDICATES[it.detail[-2:]])
    if it.opcode == "br" and it.operands:
        for label in it.detail:
            yield f"always to {label}", replace(it, operands=[], detail=[label])
    if it.opcode == "call" and it.detail.kind == "global":
        name, types = it.detail.value, [operand.type for operand in it.operands]
        if name[:5] == "llvm." and name[6:9] in INTRINSICS:
            yield "reversed", replace(it, detail=replace(it.detail, value=name[:6] + INTRINSICS[name[6:9]] + name[9:]))
        elif (
            name[:5] != "llvm."
            and len(types) > 1
            and types[-1] == types[-2]
            and "sret" not in it.operands[-2].attributes
        ):
            yield "with arguments swapped", replace(it, operands=it.operands[:-2] + it.operands[:-3:-1])
    is_field = it.opcode == "getelementptr" and it.detail.kind == "struct"
    for index, operand in enumerate(it.operands if it.opcode != "switch" and not is_field else ()):
        if operand.kind == "int" and operand.type.bits > 1:
            for value in {operand.value + 1, operand.value - 1, operand.value * 2} - {operand.value}:
                operands = it.operands[:index] + [replace(operand, value=value)] + it.operands[index + 1 :]
                yield f"with {value} for {operand.value}", replace(it, operands=operands)
