"""Compares instructions with the code that LLVM makes of them, and their poison with LLVM's interpreter."""

import random
import re
import subprocess
from pathlib import Path
from types import SimpleNamespace

import z3
from z3 import BitVec, BitVecVal, Bool, If

from .. import proved
from ..build import ROOT, TARGETS, compilers, run
from ..difftest import random_bytes
from ..solve import check
from ..values import Value, formula, known, variables
from .memory import Hostile, Pointer, Region
from .parse import Parser
from .semantics import SEMANTICS, name_of, undefined
from .state import State

SLOT, SLOTS, OBJECT = 64, 6, 1 << 18
FEATURES = {"x64": "+avx2,+bmi,+bmi2,+lzcnt,+popcnt", "arm64": "+neon"}
AVX512 = ",+avx512bw,+avx512vl,+avx512vbmi,+avx512vbmi2"
EMULATORS = {"x64": [], "arm64": ["qemu-aarch64", "-L", "/usr/aarch64-linux-gnu"]}
DRIVER = f"""
#include <stdio.h>
extern void (*const shapes[])(const char*, char*);
int main() {{
    struct {{ char in[{SLOT * SLOTS}]; unsigned shape; }} it;
    for (char out[{SLOT}]; fread(&it, sizeof it, 1, stdin); fwrite(out, sizeof out, 1, stdout)) shapes[it.shape](it.in, out);
}}"""


def shape(it):
    """The text, with the operands numbered."""
    text = re.sub(r"( #\d+)?(, !.*)?$", "", it.text.partition(" = ")[2])
    names = list({operand.value: None for operand in it.operands if operand.kind in ("local", "global")})
    for index, name in enumerate(names):
        text = re.sub(rf'[%@]"?{re.escape(name)}"?(?![-\w.$])', f"%in:{index}", text)
    return "%r = " + re.sub(r"noundef |range\(.*?\) ", "", text).replace("%in:", "%in")


def inputs_of(it):
    return {operand.value: operand.type for operand in it.operands if operand.kind == "local"}


def in_memory(type_):
    if type_.kind == "ptr":
        return "i64"
    return type_.text.replace(type_.lane.text, f"i{8 * type_.lane.size}") if type_.lane.bits % 8 else type_.text


def definition(index, it):
    lines = [f"define void @shape{index}(ptr %from, ptr %to) #0 {{"]
    for at, (name, type_) in enumerate(inputs_of(it).items()):
        spelled = re.search(rf'(%"[^"]*"|%[\w.]+) %{name}\b', it.text)
        stored = spelled[1] if spelled else in_memory(type_)
        lines += [
            f"%p{at} = getelementptr i8, ptr %from, i64 {SLOT * at}",
            f"%m{at} = load {stored}, ptr %p{at}, align 1",
        ]
        if type_.kind == "ptr":
            lines.append(f"%{name} = getelementptr i8, ptr @object, i64 %m{at}")
        elif type_.lane.bits % 8:
            lines.append(f"%{name} = trunc {stored} %m{at} to {type_.text}")
        else:
            lines[-1] = lines[-1].replace(f"%m{at}", f"%{name}")
    lines.append(it.text)
    if it.type.kind == "ptr":
        is_moved = it.opcode in ("getelementptr", "select")
        lines += [
            "%i = ptrtoint ptr %r to i64",
            f"%s = sub i64 %i, {'ptrtoint (ptr @object to i64)' if is_moved else 0}",
        ]
    elif it.type.lane.bits % 8:
        lines.append(f"%s = zext {it.type.text} %r to {in_memory(it.type)}")
    spelled = re.match(r'%r = insertvalue (%"[^"]*"|%[\w.]+) ', it.text)
    result = "%s" if lines[-1].startswith("%s") else "%r"
    return "\n".join(
        lines + [f"store {spelled[1] if spelled else in_memory(it.type)} {result}, ptr %to, align 1", "ret void", "}"]
    )


class Machine(State):
    def __init__(self, it, inputs):
        super().__init__(SimpleNamespace(pointers={}, addresses={}), None)
        self.required, self.object = [], Region("object", Hostile(0, OBJECT))
        start = Pointer(self.object, 0, 0)
        pointed = lambda value: self.point(self.moved(start, value.term, 1), value.poison)
        values = {name: pointed(inputs[name]) if a.kind == "ptr" else inputs[name] for name, a in inputs_of(it).items()}
        self.result = self.compute(
            it, [values[a.value] if a.kind == "local" else self.constant(a) for a in it.operands]
        )
        if it.type.kind == "ptr" and it.opcode in ("getelementptr", "select"):
            self.result = Value.of(self.result.term - self.object.anchor, self.result.poison)

    masks_hide, compares_bits = False, True
    bits_of_float = staticmethod(z3.fpToIEEEBV)

    def violates(self, what, condition):
        return known(condition)

    def require(self, what, goal):
        self.required.append(goal)


def structured(rng, name, type_, is_plain):
    """Terms of the kinds that get special treatment."""
    if type_.fields:
        value = undefined(type_.size)
        for at, it in zip(type_.offsets, type_.fields):
            value.bytes[at : at + it.size] = it.size and structured(rng, f"{name}+{at}", it, is_plain).bytes or []
        return value
    if type_.lane.bits % 8:
        lanes = [BitVec(f"{name}.{at}", type_.lane.bits) for at in range(type_.count or 1)]
        return Value.join(Value.of(z3.ZeroExt(-it.size() % 8, it)) for it in lanes)
    size, kinds = rng.choice([it for it in (1, 2, 4, 8) if type_.size % it == 0]), rng.sample(
        range(5), rng.choice([1, 2])
    )
    size, lanes = type_.lane.size if is_plain else size, []
    for at in range(0, type_.size, size):
        a, b, holds = BitVec(f"{name}.{at}", 8 * size), BitVec(f"{name}.{at}.other", 8 * size), Bool(f"holds.{at}")
        constant = BitVecVal(int.from_bytes(random_bytes(rng, size, [8, 16, 32]), "little"), 8 * size)
        ones = BitVecVal(-1, 8 * size)
        lanes.append(
            [a, constant, If(holds, ones, 0), If(holds, 0, ones), If(holds, a, b)][not is_plain and rng.choice(kinds)]
        )
    return Value.join(map(Value.of, lanes))


def leaves(term):
    return {term} if z3.is_const(term) and variables(term) else set().union(*map(leaves, term.children()))


def cases(it):
    """Inputs, the result, and which bytes of it have poison."""
    rng, found = random.Random(it.text), []
    for round_ in range(6):
        inputs = {
            name: structured(rng, name, type_, round_ < 2 or it.operands[0].type.kind == "ptr")
            for name, type_ in inputs_of(it).items()
        }
        machine, free = Machine(it, inputs), set().union(*(leaves(value.term) for value in inputs.values()))
        for _ in range(40):
            model, pool = z3.Model(), [rng.getrandbits(64), rng.randrange(OBJECT), OBJECT]
            model.update_value(machine.object.anchor, BitVecVal(1 << 32, 64))
            for leaf in free:
                bits, is_near = 1 if z3.is_bool(leaf) else leaf.size(), it.operands[0].type.kind == "ptr"
                pool += [rng.randrange(4)] * ("element" in it.opcode)
                edge = rng.choice([0, 0, OBJECT - 32, pool[1]] if is_near else [0, 1 << bits - 1]) + rng.randrange(
                    -8, 40
                )
                anything = int.from_bytes(random_bytes(rng, (bits + 7) // 8, pool), "little")
                pool.append(rng.choice([anything, edge if is_near else anything, edge, pool[-1]]))
                model.update_value(leaf, leaf.sort().cast(pool[-1] % 2 == 0 if z3.is_bool(leaf) else pool[-1]))
            holds = lambda condition: z3.is_true(model.eval(formula(condition)))
            bytes_ = lambda value: model.eval(value.term).as_long().to_bytes(SLOT, "little")
            is_far = any(
                a.kind == "ptr" and holds(z3.UGT(inputs[name].term, 1 << 30)) for name, a in inputs_of(it).items()
            )
            if all(map(holds, machine.required)) and not (is_far and it.opcode == "icmp"):
                record = b"".join(map(bytes_, inputs.values())).ljust(SLOT * SLOTS, b"\0")
                found.append((record, bytes_(machine.result), list(map(holds, machine.result.poisons))))
    return found, leaks_poison(it)


def leaks_poison(it):
    """Whether a result without poison may depend on an input that has it."""

    def machine(prefix):
        def byte(name):
            return Value.of(
                If(Bool(f"{name}.poison"), BitVec(prefix + name, 8), BitVec(name, 8)), Bool(f"{name}.poison")
            )

        return Machine(it, {a: Value.join(byte(f"{a}.{at}") for at in range(b.size)) for a, b in inputs_of(it).items()})

    first, second = machine("first."), machine("second.")
    is_float = it.type.lane.kind == "float"
    if all(isinstance(byte, bool) or z3.is_or(byte) and (is_float or it.type.kind == "int") for byte in first.result.poisons):
        needed = lambda lane: {f"{a.removeprefix('first.')}.poison" for a in variables(lane.term) if "first." in a}
        lanes = first.result.split(it.type.lane.size) if is_float else [first.result]
        if all(needed(a) <= set(map(str, formula(byte).children())) for a in lanes for byte in a.poisons):
            return False
    pairs = zip(first.result.split(1), second.result.split(1))
    return any(check([*first.required, z3.Not(formula(a.poison)), a.term != b.term])[0] != "unsat" for a, b in pairs)


def differences(module, code, parallel):
    is_pure = lambda it: it.opcode == "getelementptr" or name_of(it) in SEMANTICS and it.opcode != "freeze"
    fits = lambda it: all(a.kind != "expression" and 0 < a.type.size <= SLOT for a in it.operands) and it.type.size
    shapes = [
        Parser(module, text).statement() for text in sorted({shape(it) for it in code if is_pure(it) and fits(it)})
    ]
    shapes = [it for it in shapes if not (it.opcode == "insertvalue" and it.operands[1].type.kind == "ptr")]
    lines = [it for it in module.lines if it.startswith(("target ", "%"))]
    types, tools = proved.hashed(*lines), compilers()
    has_types = lambda it: bool(re.search(r"%(?!r\b|in\d)", it.text))
    key = lambda it: proved.hashed(proved.PROVER, tools, module.target, it.text, types * has_types(it))
    shapes = [it for it in shapes if not proved.has(key(it))]
    expected = dict(parallel(cases, shapes, True))
    wrong = {it: "poison leaks" for it in shapes if expected[it][1]}
    wrong |= {it: "too few cases" for it in shapes if sum(not all(a[2]) for a in expected[it][0]) < 10}
    if "avx512_vbmi2" not in Path("/proc/cpuinfo").read_text() and any("avx512" in it.text for it in shapes):
        print("::warning::this processor has no AVX-512 to compare with")
        shapes, proved.is_complete = [it for it in shapes if "avx512" not in it.text], False

    lines += [f"@object = global [{OBJECT} x i8] zeroinitializer"]
    lines += [
        f'attributes #0 = {{ "target-features"="{FEATURES[module.target]}{AVX512 * any("avx512" in it.text for it in shapes)}" }}'
    ]
    lines += [definition(index, it) for index, it in enumerate(shapes)]
    table = ", ".join(f"ptr @shape{index}" for index in range(len(shapes)))
    ir, driver, program = (module.path.with_suffix(it) for it in (".shapes.ll", ".driver.c", ".shapes"))
    ir.write_text("\n".join(lines + [f"@shapes = constant [{len(shapes)} x ptr] [{table}]"]))
    driver.write_text(DRIVER)
    run("clang", f"--target={TARGETS[module.target]}", "-w", "-fuse-ld=lld", ir, driver, "-o", program)
    all_ = [(index, it, case) for index, it in enumerate(shapes) for case in expected[it][0]]
    records = b"".join(case[0] + index.to_bytes(4, "little") for index, _, case in all_)
    out = subprocess.run([*EMULATORS[module.target], program], input=records, capture_output=True, check=True).stdout
    for at, (_, it, (record, result, poisons)) in enumerate(all_):
        mask = 1 if it.type.text == "i1" else 255
        if any((a ^ b) & mask and not poison for a, b, poison in zip(result, out[SLOT * at :], poisons)):
            wrong[it] = f"{out[SLOT * at : SLOT * at + it.type.size].hex()} from {record.hex()}"

    generic = [it for it in all_ if not re.match(r"llvm\.(x86|aarch64|pext)|\w+value|sitofp", name_of(it[1]))]
    escaped = "".join(f"\\{byte:02X}" for _, _, case in generic for byte in case[0])
    lines += [
        f'@in = constant [{len(escaped) // 3} x i8] c"{escaped}"',
        "define void @main() {",
        f"%to = alloca [{SLOT} x i8]",
    ]
    for at, (index, _, _) in enumerate(generic):
        lines.append(f"call void @shape{index}(ptr getelementptr (i8, ptr @in, i64 {SLOT * SLOTS * at}), ptr %to)")
    ir.write_text("\n".join(lines + ["ret void", "}"]))
    [interpreter] = Path(run("rustc", "--print=sysroot", cwd=ROOT).strip()).glob("lib/rustlib/*/bin/llubi")
    trace = subprocess.run([interpreter, "--verbose", ir], capture_output=True, text=True, check=True).stderr
    for (_, it, (record, _, poisons)), found in zip(generic, re.findall(r"  %r = .* => (.*)", trace), strict=True):
        lanes = zip(found.strip("{ }").split(", "), poisons[:: it.type.lane.size if it.type.lane.bits else 8])
        if any(lane == "poison" and not poison for lane, poison in lanes):
            wrong[it] = f"poison from {record.hex()}"
    for it in set(shapes) - wrong.keys():
        proved.add(key(it))
    yield from (f"{it.text}: {what}" for it, what in wrong.items())
