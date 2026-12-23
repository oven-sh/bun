// Copyright (C) 2021 Igalia S.L.
// Copyright (C) 2026 Anthropic PBC.
//
// Redistribution and use in source and binary forms, with or without
// modification, are permitted provided that the following conditions
// are met:
// 1. Redistributions of source code must retain the above copyright
//    notice, this list of conditions and the following disclaimer.
// 2. Redistributions in binary form must reproduce the above copyright
//    notice, this list of conditions and the following disclaimer in the
//    documentation and/or other materials provided with the distribution.
//
// THIS SOFTWARE IS PROVIDED BY APPLE INC. AND ITS CONTRIBUTORS ``AS IS''
// AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
// THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
// PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL APPLE INC. OR ITS CONTRIBUTORS
// BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
// CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
// SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
// INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
// CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
// ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF
// THE POSSIBILITY OF SUCH DAMAGE.

import { asm } from "./assembler.ts";
import {
  Address,
  asLabelReference,
  BaseIndex,
  Immediate,
  immediateValue,
  Instruction,
  LabelReference,
  LocalLabel,
  LocalLabelReference,
  Node,
  noOrigin,
  RegisterID,
  SpecialRegister,
  type CodeOrigin,
  type Sequence,
} from "./ast.ts";
import { lowerDefault, type Backend } from "./backends.ts";
import { assignRegistersToTemporaries, memoize, runPasses, Tmp, type Pass } from "./opt.ts";
import {
  hasValue,
  riscDropTags,
  riscLowerMalformedAddresses,
  riscLowerMalformedImmediates,
  riscLowerMisplacedAddresses,
  riscLowerMisplacedImmediates,
} from "./risc.ts";

// Naming conventions
//
// x<number> => GPR, used to operate with 32-bit and 64-bit integer values
// f<number> => FPR, used to operate with 32-bit and 64-bit floating-point values
//
// GPR conventions, to match the baseline JIT:
//
// x0  => not used (except where needed for operations) (RISC-V hard-wired zero register)
// x1  => la (through alias ra) (RISC-V return address register)
// x2  => sp (through alias sp) (RISC-V stack pointer register)
// x3  => not used (RISC-V global pointer register)
// x4  => not used (RISC-V thread pointer register)
// x5  => t8
// x6  => t9
// x7  => t10
// x8  => cfr (through alias fp) (RISC-V frame pointer register)
// x9  => csr0
// x10 => t0
// x11 => t1
// x12 => t2
// x13 => t3
// x14 => t4
// x15 => t5
// x16 => t6
// x17 => t7
// x18 => csr1
// x19 => csr2
// x20 => csr3
// x21 => csr4
// x22 => csr5
// x23 => csr6 (metadataTable)
// x24 => csr7 (PB)
// x25 => csr8 (numberTag)
// x26 => csr9 (notCellMask)
// x27 => csr10
// x28 => scratch register
// x29 => scratch register
// x30 => scratch register
// x31 => scratch register
//
// t11 and t12 are unmapped: the baseline JIT assigns them x28 and x29, which are scratch
// registers here, so any .asm use of them is a build error.
//
// FPR conventions, to match the baseline JIT:
//
// f0  => not used
// f1  => not used
// f2  => not used
// f3  => not used
// f4  => not used
// f5  => not used
// f6  => not used
// f7  => not used
// f8  => csfr0
// f9  => csfr1
// f10 => ft0
// f11 => ft1
// f12 => ft2
// f13 => ft3
// f14 => ft4
// f15 => ft5
// f16 => ft6
// f17 => ft7
// f18 => csfr2
// f19 => csfr3
// f20 => csfr4
// f21 => csfr5
// f22 => csfr6
// f23 => csfr7
// f24 => csfr8
// f25 => csfr9
// f26 => csfr10
// f27 => csfr11
// f28 => scratch register
// f29 => scratch register
// f30 => scratch register
// f31 => scratch register

const RISCV64_EXTRA_GPRS = ["x28", "x29", "x30", "x31"].map(name => new SpecialRegister(name));
const RISCV64_EXTRA_FPRS = ["f28", "f29", "f30", "f31"].map(name => new SpecialRegister(name));

const RISCV64_REGISTERS = new Map([
  ["t0", "x10"],
  ["t1", "x11"],
  ["t2", "x12"],
  ["t3", "x13"],
  ["t4", "x14"],
  ["t5", "x15"],
  ["t6", "x16"],
  ["t7", "x17"],
  ["t8", "x5"],
  ["t9", "x6"],
  ["t10", "x7"],
  ["csr0", "x9"],
  ["csr1", "x18"],
  ["csr2", "x19"],
  ["csr3", "x20"],
  ["csr4", "x21"],
  ["csr5", "x22"],
  ["csr6", "x23"],
  ["csr7", "x24"],
  ["csr8", "x25"],
  ["csr9", "x26"],
  ["csr10", "x27"],
  ["lr", "ra"],
  ["sp", "sp"],
  ["cfr", "fp"],
  ["csfr0", "f8"],
  ["csfr1", "f9"],
  ["ft0", "f10"],
  ["ft1", "f11"],
  ["ft2", "f12"],
  ["ft3", "f13"],
  ["ft4", "f14"],
  ["ft5", "f15"],
  ["ft6", "f16"],
  ["ft7", "f17"],
  ["csfr2", "f18"],
  ["csfr3", "f19"],
  ["csfr4", "f20"],
  ["csfr5", "f21"],
  ["csfr6", "f22"],
  ["csfr7", "f23"],
  ["csfr8", "f24"],
  ["csfr9", "f25"],
  ["csfr10", "f26"],
  ["csfr11", "f27"],
]);

type Operands = readonly Node[];

function riscv64OperandType(operand: Node): string {
  if (operand instanceof SpecialRegister) return operand.name.startsWith("x") ? "RegisterID" : "FPRegisterID";
  if (operand instanceof Tmp) return operand.kind === "gpr" ? "RegisterID" : "FPRegisterID";
  return operand.constructor.name;
}

/** The names of the operands' classes, e.g. "Address, RegisterID". */
function riscv64OperandTypes(operands: Operands): string {
  return operands.map(riscv64OperandType).join(", ");
}

function riscv64ValidateOperands(operands: Operands, ...expected: string[]): void {
  const types = riscv64OperandTypes(operands);
  if (!expected.includes(types)) throw new Error(`Unable to match operands [${types}]`);
}

function isIImmediate(value: bigint): boolean {
  return value >= -0x800n && value <= 0x7ffn;
}

function riscv64RequiresLoad(operand: Immediate | Address): boolean {
  const immediate = operand instanceof Address ? operand.offset : operand;
  return !(immediate instanceof Immediate && isIImmediate(immediate.value));
}

const ROUNDING_MODES: Record<string, string> = { floor: "rdn", ceil: "rup", round: "rne", truncate: "rtz" };

class RISCV64RoundingMode extends Node {
  readonly mode: string;

  constructor(mode: string) {
    super(noOrigin);
    this.mode = mode;
  }

  dump(): string {
    return ROUNDING_MODES[this.mode];
  }
}

class RISCV64MemoryOrdering extends Node {
  readonly ordering: "rw" | "iorw";

  constructor(ordering: "rw" | "iorw") {
    super(noOrigin);
    this.ordering = ordering;
  }

  dump(): string {
    return this.ordering;
  }
}

function riscv64Operand(operand: Node): string {
  if (operand instanceof Immediate || operand instanceof Address) {
    if (riscv64RequiresLoad(operand)) throw new Error(`Invalid immediate value or offset ${operand.dump()} at ${operand.codeOrigin}`);
    return operand instanceof Address ? `${operand.offset.dump()}(${riscv64Operand(operand.base)})` : operand.dump();
  }
  if (operand instanceof SpecialRegister || operand instanceof RISCV64RoundingMode || operand instanceof RISCV64MemoryOrdering)
    return operand.dump();
  if (operand.isLabel()) return asLabelReference(operand).asmLabel();
  const register = RISCV64_REGISTERS.get(operand.dump());
  if (register === undefined) throw new Error(`Bad register name ${operand.dump()}`);
  return register;
}

/** A pattern for opcodes, and what appends the lowering of such an instruction. It is given the pattern's groups. */
type Rule = [pattern: RegExp, emit: (newList: Node[], node: Instruction, ...groups: string[]) => void];

/** Lowers each instruction by the first rule that matches it. It stays as it is if there is none, or if that appends nothing. */
function applyRules(list: readonly Node[], rules: readonly Rule[]): Node[] {
  const pass: Pass = opcode => {
    for (const [pattern, emit] of rules) {
      const groups = pattern.exec(opcode)?.slice(1);
      if (groups) return (node, newList) => emit(newList, node, ...groups);
    }
  };
  return runPasses(list, [pass]);
}

function append(newList: Node[], node: Instruction, opcode: string, operands: Operands): void {
  newList.push(new Instruction(node.codeOrigin, opcode, operands));
}

function immediate(node: Instruction, value: number | bigint): Immediate {
  return new Immediate(node.codeOrigin, BigInt(value));
}

function riscv64LowerEmitMask(newList: Node[], node: Instruction, size: string, source: Node, destination: Node): void {
  if (size === "p" || size === "q") return;
  const shiftSize = size === "h" ? 48 : 32;
  append(newList, node, "rv_slli", [source, immediate(node, shiftSize), destination]);
  append(newList, node, "rv_srli", [destination, immediate(node, shiftSize), destination]);
}

function riscv64LowerEmitSignExtension(newList: Node[], node: Instruction, size: string, source: Node, destination: Node): void {
  if (size === "b") {
    append(newList, node, "rv_slli", [source, immediate(node, 56), destination]);
    append(newList, node, "rv_srai", [destination, immediate(node, 56), destination]);
  } else if (size === "i") {
    append(newList, node, "rv_sext.w", [source, destination]);
  }
}

function riscv64LowerOperandIntoRegister(newList: Node[], node: Instruction, operand: Node): Node {
  if (!operand.isImmediate()) {
    riscv64ValidateOperands([operand], "RegisterID");
    return operand;
  }
  const register = new Tmp(node.codeOrigin, "gpr");
  append(newList, node, "rv_li", [operand, register]);
  return register;
}

/** The result is a temporary, unless `size` is that of a whole register. */
function riscv64LowerOperandIntoRegisterAndSignExtend(newList: Node[], node: Instruction, operand: Node, size: string): Node {
  const source = riscv64LowerOperandIntoRegister(newList, node, operand);
  const destination = size === "p" || size === "q" || source instanceof Tmp ? source : new Tmp(node.codeOrigin, "gpr");
  riscv64LowerEmitSignExtension(newList, node, size, source, destination);
  return destination;
}

function riscv64LowerMisplacedAddresses(list: readonly Node[]): Node[] {
  function emit(newList: Node[], node: Instruction, operation: string, condition: string): void {
    if (riscv64OperandTypes(node.operands) !== "Immediate, Address, LocalLabelReference") return;
    const tmp = new Tmp(node.codeOrigin, "gpr");
    append(newList, node, "loadi", [node.operands[1], tmp]);
    append(newList, node, `${operation}i`, [tmp, node.operands[0], tmp]);
    append(newList, node, "storei", [tmp, node.operands[1]]);
    append(newList, node, `bti${condition}`, [tmp, node.operands[2]]);
  }

  return applyRules(list, [[/^b(add|sub)i(z|nz|s)$/, emit]]);
}

function riscv64LowerAddressLoads(list: readonly Node[]): Node[] {
  function emitOffset(newList: Node[], node: Instruction, value: bigint, dest: Node): void {
    if (value === 0n) return;
    const offset = immediate(node, value);
    if (riscv64RequiresLoad(offset)) {
      const tmp = new Tmp(node.codeOrigin, "gpr");
      append(newList, node, "rv_li", [offset, tmp]);
      append(newList, node, "rv_add", [dest, tmp, dest]);
    } else {
      append(newList, node, "rv_addi", [dest, offset, dest]);
    }
  }

  function emitLea(newList: Node[], node: Instruction): void {
    riscv64ValidateOperands(node.operands, "Address, RegisterID", "BaseIndex, RegisterID", "LabelReference, RegisterID");
    const [source, dest] = node.operands;
    if (source instanceof Address) {
      if (riscv64RequiresLoad(source)) throw new Error("Invalid address");
      append(newList, node, "rv_addi", [source.base, source.offset, dest]);
    } else if (source instanceof BaseIndex) {
      append(newList, node, "rv_slli", [source.index, immediate(node, source.scaleShift()), dest]);
      append(newList, node, "rv_add", [dest, source.base, dest]);
      emitOffset(newList, node, immediateValue(source.offset), dest);
    } else if (source instanceof LabelReference) {
      append(newList, node, "rv_la", [source, dest]);
      emitOffset(newList, node, source.offset, dest);
    }
  }

  function emitLabelAddress(newList: Node[], node: Instruction): void {
    riscv64ValidateOperands(node.operands, "LabelReference, RegisterID");
    append(newList, node, node.opcode === "globaladdr" ? "rv_la" : "rv_lla", node.operands);
  }

  return applyRules(list, [
    [/^lea(p|q)$/, emitLea],
    [/^(globaladdr|pcrtoaddr)$/, emitLabelAddress],
  ]);
}

/** `op a, b` is `op b, a, b`. */
function threeOperands({ operands }: Instruction): Operands {
  return operands.length === 2 ? [operands[1], operands[0], operands[1]] : operands;
}

function riscv64LowerImmediateSubtraction(list: readonly Node[]): Node[] {
  function emit(newList: Node[], node: Instruction, size: string): void {
    if (!node.operands.some(operand => operand instanceof Immediate)) return;
    const operands = threeOperands(node);
    riscv64ValidateOperands(operands, "RegisterID, Immediate, RegisterID");
    const nimmediate = immediate(node, -immediateValue(operands[1]));
    if (riscv64RequiresLoad(nimmediate)) {
      const tmp = new Tmp(node.codeOrigin, "gpr");
      append(newList, node, "rv_li", [operands[1], tmp]);
      append(newList, node, "rv_sub", [operands[0], tmp, operands[2]]);
    } else {
      append(newList, node, "rv_addi", [operands[0], nimmediate, operands[2]]);
    }
    riscv64LowerEmitMask(newList, node, size, operands[2], operands[2]);
  }

  return applyRules(list, [[/^sub(i|p|q)$/, emit]]);
}

function riscv64LowerOperation(list: readonly Node[], codeOrigin: CodeOrigin): Node[] {
  const loadSuffixes: Record<string, string> = {
    b: "bu",
    bsi: "b",
    bsq: "b",
    h: "hu",
    hsi: "h",
    hsq: "h",
    i: "wu",
    is: "w",
    p: "d",
    q: "d",
  };
  const storeSuffixes: Record<string, string> = { b: "b", h: "h", i: "w", p: "d", q: "d" };

  function emitLoadOperation(newList: Node[], node: Instruction, size: string): void {
    riscv64ValidateOperands(node.operands, "Address, RegisterID");
    append(newList, node, `rv_l${loadSuffixes[size]}`, node.operands);
    if (size === "bsi" || size === "hsi") riscv64LowerEmitMask(newList, node, "i", node.operands[1], node.operands[1]);
  }

  function emitStoreOperation(newList: Node[], node: Instruction, size: string): void {
    riscv64ValidateOperands(node.operands, "RegisterID, Address");
    append(newList, node, `rv_s${storeSuffixes[size]}`, node.operands);
  }

  function emitTransferOperation(newList: Node[], node: Instruction, size: string): void {
    riscv64ValidateOperands(node.operands, "Address, Address");
    const tmp = new Tmp(node.codeOrigin, "gpr");
    append(newList, node, `rv_l${loadSuffixes[size]}`, [node.operands[0], tmp]);
    append(newList, node, `rv_s${storeSuffixes[size]}`, [tmp, node.operands[1]]);
  }

  function emitMove(newList: Node[], node: Instruction): void {
    riscv64ValidateOperands(node.operands, "RegisterID, RegisterID", "Immediate, RegisterID");
    append(newList, node, node.operands[0].isRegister() ? "rv_mv" : "rv_li", node.operands);
  }

  function emitJump(newList: Node[], node: Instruction): void {
    riscv64ValidateOperands(node.operands, "RegisterID", "LabelReference", "LocalLabelReference");
    append(newList, node, node.operands[0].isRegister() ? "rv_jr" : "rv_tail", node.operands);
  }

  function emitCall(newList: Node[], node: Instruction): void {
    riscv64ValidateOperands(node.operands, "RegisterID", "LabelReference", "LocalLabelReference");
    append(newList, node, node.operands[0].isRegister() ? "rv_jalr" : "rv_call", node.operands);
  }

  function emitPush(newList: Node[], node: Instruction): void {
    const sp = RegisterID.forName(node.codeOrigin, "sp");
    const size = 8 * node.operands.length;
    append(newList, node, "rv_addi", [sp, immediate(node, -size), sp]);
    node.operands.toReversed().forEach((op, index) => {
      const offset = size - 8 * (index + 1);
      append(newList, node, "rv_sd", [op, new Address(node.codeOrigin, sp, immediate(node, offset))]);
    });
  }

  function emitPop(newList: Node[], node: Instruction): void {
    const sp = RegisterID.forName(node.codeOrigin, "sp");
    const size = 8 * node.operands.length;
    node.operands.forEach((op, index) => {
      const offset = size - 8 * (index + 1);
      append(newList, node, "rv_ld", [new Address(node.codeOrigin, sp, immediate(node, offset)), op]);
    });
    append(newList, node, "rv_addi", [sp, immediate(node, size), sp]);
  }

  function binaryOperands(node: Instruction, acceptsLeadingImmediate: boolean): Operands {
    const operands = threeOperands(node);
    if (acceptsLeadingImmediate && riscv64OperandTypes(operands) === "Immediate, RegisterID, RegisterID")
      return [operands[1], operands[0], operands[2]];
    riscv64ValidateOperands(operands, "RegisterID, RegisterID, RegisterID", "RegisterID, Immediate, RegisterID");
    return operands;
  }

  function emitAdditionOperation(newList: Node[], node: Instruction, operation: string, size: string): void {
    const operands = binaryOperands(node, operation === "add");
    append(newList, node, `rv_${operation}${operands[1] instanceof Immediate ? "i" : ""}${size === "i" ? "w" : ""}`, operands);
    riscv64LowerEmitMask(newList, node, size, operands[2], operands[2]);
  }

  function emitMultiplicationOperation(newList: Node[], node: Instruction, operation: string, size: string, signedness: string): void {
    const operands = binaryOperands(node, operation === "mul");
    append(newList, node, `rv_${operation}${operation !== "mul" && signedness !== "s" ? "u" : ""}${size === "i" ? "w" : ""}`, operands);
    riscv64LowerEmitMask(newList, node, size, operands[2], operands[2]);
  }

  function emitShiftOperation(newList: Node[], node: Instruction, operation: string, size: string): void {
    const operands = binaryOperands(node, false);
    const shiftOpcode = operation === "l" ? "sll" : operation === "r" ? "sra" : "srl";
    append(newList, node, `rv_${shiftOpcode}${operands[1] instanceof Immediate ? "i" : ""}${size === "i" ? "w" : ""}`, operands);
    riscv64LowerEmitMask(newList, node, size, operands[2], operands[2]);
  }

  function emitRotateOperation(newList: Node[], node: Instruction, direction: string, size: string): void {
    riscv64ValidateOperands(node.operands, "RegisterID, RegisterID");

    const lhs = node.operands[1];
    const rhs = node.operands[0];
    const bits = size === "i" ? 32 : 64;
    const suffix = size === "i" ? "w" : "";

    const inverseAmount = new Tmp(node.codeOrigin, "gpr");
    append(newList, node, "rv_li", [immediate(node, bits), inverseAmount]);
    const realAmount = new Tmp(node.codeOrigin, "gpr");
    append(newList, node, `rv_rem${suffix}`, [rhs, inverseAmount, realAmount]);
    append(newList, node, `rv_sub${suffix}`, [inverseAmount, realAmount, inverseAmount]);
    const leftRegister = new Tmp(node.codeOrigin, "gpr");
    append(newList, node, `rv_sll${suffix}`, [lhs, direction === "l" ? realAmount : inverseAmount, leftRegister]);
    const rightRegister = new Tmp(node.codeOrigin, "gpr");
    append(newList, node, `rv_srl${suffix}`, [lhs, direction === "l" ? inverseAmount : realAmount, rightRegister]);
    append(newList, node, "rv_or", [leftRegister, rightRegister, lhs]);
  }

  function emitLogicalOperation(newList: Node[], node: Instruction, operation: string, size: string): void {
    const operands = binaryOperands(node, false);
    append(newList, node, `rv_${operation}${operands[1] instanceof Immediate ? "i" : ""}`, operands);
    riscv64LowerEmitMask(newList, node, size, operands[2], operands[2]);
  }

  function emitComplementOperation(newList: Node[], node: Instruction, operation: string, size: string): void {
    riscv64ValidateOperands(node.operands, "RegisterID");
    const complementOpcode = operation === "neg" && size === "i" ? "negw" : operation;
    append(newList, node, `rv_${complementOpcode}`, [node.operands[0], node.operands[0]]);
    riscv64LowerEmitMask(newList, node, size, node.operands[0], node.operands[0]);
  }

  function emitBitExtensionOperation(newList: Node[], node: Instruction, extension: string, fromSize: string, toSize: string): void {
    riscv64ValidateOperands(node.operands, "RegisterID, RegisterID");
    const [source, dest] = node.operands;
    switch (`${extension} ${fromSize} ${toSize}`) {
      case "s i p":
      case "s i q":
        append(newList, node, "rv_sext.w", node.operands);
        return;
      case "z i p":
      case "z i q":
        append(newList, node, "rv_slli", [source, immediate(node, 32), dest]);
        append(newList, node, "rv_srli", [dest, immediate(node, 32), dest]);
        return;
      case "s b i":
        append(newList, node, "rv_slli", [source, immediate(node, 56), dest]);
        append(newList, node, "rv_srai", [dest, immediate(node, 24), dest]);
        append(newList, node, "rv_srli", [dest, immediate(node, 32), dest]);
        return;
      case "s b q":
        append(newList, node, "rv_slli", [source, immediate(node, 56), dest]);
        append(newList, node, "rv_srai", [dest, immediate(node, 56), dest]);
        return;
      case "s h i":
        append(newList, node, "rv_slli", [source, immediate(node, 48), dest]);
        append(newList, node, "rv_srai", [dest, immediate(node, 16), dest]);
        append(newList, node, "rv_srli", [dest, immediate(node, 32), dest]);
        return;
      case "s h q":
        append(newList, node, "rv_slli", [source, immediate(node, 48), dest]);
        append(newList, node, "rv_srai", [dest, immediate(node, 48), dest]);
        return;
      default:
        throw new Error("Invalid bit-extension combination");
    }
  }

  function emitZeroCountOperation(newList: Node[], node: Instruction, side: string, size: string): void {
    riscv64ValidateOperands(node.operands, "RegisterID, RegisterID");

    const from = node.operands[0];
    const to = node.operands[1];
    const bits = size === "i" ? 32 : 64;
    const suffix = size === "i" ? "w" : "";

    const count = new Tmp(node.codeOrigin, "gpr");
    append(newList, node, "rv_xor", [count, count, count]);
    const tmp = new Tmp(node.codeOrigin, "gpr");
    append(newList, node, "rv_li", [immediate(node, side === "t" ? bits : bits - 1), tmp]);
    const loopLabel = LocalLabel.unique(codeOrigin, "begin_count_loop");
    newList.push(loopLabel);
    const check = new Tmp(node.codeOrigin, "gpr");
    append(newList, node, `rv_srl${suffix}`, [from, side === "t" ? count : tmp, check]);
    append(newList, node, "rv_andi", [check, immediate(node, 1), check]);
    const returnLabel = LocalLabel.unique(codeOrigin, "return_count");
    append(newList, node, "rv_bgtz", [check, new LocalLabelReference(node.codeOrigin, returnLabel)]);
    append(newList, node, `rv_addi${suffix}`, [count, immediate(node, 1), count]);
    if (side === "t") {
      append(newList, node, "rv_blt", [count, tmp, new LocalLabelReference(node.codeOrigin, loopLabel)]);
    } else {
      append(newList, node, `rv_addi${suffix}`, [tmp, immediate(node, -1), tmp]);
      append(newList, node, "rv_bgez", [tmp, new LocalLabelReference(node.codeOrigin, loopLabel)]);
    }
    newList.push(returnLabel);
    append(newList, node, "rv_mv", [count, to]);
  }

  function emitFence(newList: Node[], node: Instruction): void {
    const ordering = new RISCV64MemoryOrdering(node.opcode === "memfence" ? "rw" : "iorw");
    append(newList, node, "rv_fence", [ordering, ordering]);
  }

  return applyRules(list, [
    [/^load(b|bsi|bsq|h|hsi|hsq|i|is|p|q)$/, emitLoadOperation],
    [/^store(b|h|i|p|q)$/, emitStoreOperation],
    [/^transfer(i|p|q)$/, emitTransferOperation],
    [/^move$/, emitMove],
    [/^jmp$/, emitJump],
    [/^call$/, emitCall],
    [/^push$/, emitPush],
    [/^pop$/, emitPop],
    [/^(add|sub)(i|p|q)$/, emitAdditionOperation],
    [/^(mul|div|rem)(i|p|q)(s?)$/, emitMultiplicationOperation],
    [/^(l|r)rotate(i|q)$/, emitRotateOperation],
    [/^(l|r|ur)shift(i|p|q)$/, emitShiftOperation],
    [/^(and|or|xor)(h|i|p|q)$/, emitLogicalOperation],
    [/^(neg|not)(i|p|q)$/, emitComplementOperation],
    [/^(s|z)x(b|h|i)2(i|p|q)$/, emitBitExtensionOperation],
    [/^(t|l)zcnt(i|q)$/, emitZeroCountOperation],
    [/^break$/, (newList, node) => append(newList, node, "rv_ebreak", [])],
    [/^(nop|ret)$/, (newList, node) => append(newList, node, `rv_${node.opcode}`, [])],
    [/^(memfence|fence)$/, emitFence],
  ]);
}

const BRANCH_OPCODES: Record<string, string> = {
  eq: "beq",
  neq: "bne",
  a: "bgtu",
  aeq: "bgeu",
  b: "bltu",
  beq: "bleu",
  gt: "bgt",
  gteq: "bge",
  lt: "blt",
  lteq: "ble",
  z: "beqz",
  nz: "bnez",
  s: "bltz",
};

function riscv64LowerTest(list: readonly Node[]): Node[] {
  const setOpcodes: Record<string, string> = { s: "sltz", z: "seqz", nz: "snez" };

  function emit(newList: Node[], node: Instruction, size: string, opcode: string): void {
    const operands = node.operands;
    if (operands.length === 2) return append(newList, node, `rv_${opcode}`, operands);
    if (hasValue(operands[0], -1n)) return append(newList, node, `rv_${opcode}`, [operands[1], operands[2]]);
    if (hasValue(operands[1], -1n)) return append(newList, node, `rv_${opcode}`, [operands[0], operands[2]]);

    const [value, mask] = operands[0].isImmediate() ? [operands[1], operands[0]] : operands;
    const tmp = new Tmp(node.codeOrigin, "gpr");
    if (value.isRegister() && mask.isRegister()) {
      append(newList, node, "rv_and", [value, mask, tmp]);
    } else {
      append(newList, node, "rv_li", [mask, tmp]);
      append(newList, node, "rv_and", [tmp, value, tmp]);
    }

    riscv64LowerEmitSignExtension(newList, node, size, tmp, tmp);
    append(newList, node, `rv_${opcode}`, [tmp, operands[2]]);
  }

  return applyRules(list, [
    [/^bt(b|i|p|q)(s|z|nz)$/, (newList, node, size, test) => emit(newList, node, size, BRANCH_OPCODES[test])],
    [/^t(b|i|p|q)(s|z|nz)$/, (newList, node, size, test) => emit(newList, node, size, setOpcodes[test])],
  ]);
}

function riscv64LowerCompare(list: readonly Node[]): Node[] {
  function emit(newList: Node[], node: Instruction, size: string, comparison: string): void {
    const lhs = riscv64LowerOperandIntoRegisterAndSignExtend(newList, node, node.operands[0], size);
    const rhs = riscv64LowerOperandIntoRegisterAndSignExtend(newList, node, node.operands[1], size);
    const dest = node.operands[2];

    switch (comparison) {
      case "eq":
      case "neq": {
        const tmp = new Tmp(node.codeOrigin, "gpr");
        append(newList, node, "rv_sub", [lhs, rhs, tmp]);
        append(newList, node, comparison === "eq" ? "rv_seqz" : "rv_snez", [tmp, dest]);
        return;
      }
      case "a":
        return append(newList, node, "rv_sltu", [rhs, lhs, dest]);
      case "aeq":
        append(newList, node, "rv_sltu", [lhs, rhs, dest]);
        append(newList, node, "rv_xori", [dest, immediate(node, 1), dest]);
        return;
      case "b":
        return append(newList, node, "rv_sltu", [lhs, rhs, dest]);
      case "beq":
        append(newList, node, "rv_sltu", [rhs, lhs, dest]);
        append(newList, node, "rv_xori", [dest, immediate(node, 1), dest]);
        return;
      case "gt":
        return append(newList, node, "rv_slt", [rhs, lhs, dest]);
      case "gteq":
        append(newList, node, "rv_slt", [lhs, rhs, dest]);
        append(newList, node, "rv_xori", [dest, immediate(node, 1), dest]);
        return;
      case "lt":
        return append(newList, node, "rv_slt", [lhs, rhs, dest]);
      case "lteq":
        append(newList, node, "rv_slt", [rhs, lhs, dest]);
        append(newList, node, "rv_xori", [dest, immediate(node, 1), dest]);
        return;
    }
  }

  return applyRules(list, [[/^c(b|i|p|q)(eq|neq|a|aeq|b|beq|gt|gteq|lt|lteq)$/, emit]]);
}

function riscv64LowerBranch(list: readonly Node[]): Node[] {
  function emitGeneric(newList: Node[], node: Instruction, size: string, condition: string): void {
    const lhs = riscv64LowerOperandIntoRegisterAndSignExtend(newList, node, node.operands[0], size);
    const rhs = riscv64LowerOperandIntoRegisterAndSignExtend(newList, node, node.operands[1], size);
    const dest = node.operands[2];

    append(newList, node, `rv_${BRANCH_OPCODES[condition]}`, [lhs, rhs, dest]);
  }

  function fourOperands({ operands }: Instruction): Operands {
    if (operands.length === 3) operands = [operands[1], operands[0], operands[1], operands[2]];
    riscv64ValidateOperands(
      operands,
      "RegisterID, RegisterID, RegisterID, LocalLabelReference",
      "RegisterID, Immediate, RegisterID, LocalLabelReference",
    );
    return operands;
  }

  function emitAddition(newList: Node[], node: Instruction, operation: string, size: string, condition: string): void {
    const operands = fourOperands(node);
    const additionOpcode = operation + (size === "i" ? "w" : "");

    const lhs = riscv64LowerOperandIntoRegister(newList, node, operands[0]);
    const rhs = riscv64LowerOperandIntoRegister(newList, node, operands[1]);
    append(newList, node, `rv_${additionOpcode}`, [lhs, rhs, operands[2]]);

    const tmp = new Tmp(node.codeOrigin, "gpr");
    append(newList, node, "rv_mv", [operands[2], tmp]);
    riscv64LowerEmitMask(newList, node, size, operands[2], operands[2]);
    append(newList, node, `rv_${BRANCH_OPCODES[condition]}`, [tmp, operands[3]]);
  }

  function emitMultiplication(newList: Node[], node: Instruction, size: string, condition: string): void {
    const result = riscv64LowerOperandIntoRegisterAndSignExtend(newList, node, node.operands[0], size);
    const rhs = riscv64LowerOperandIntoRegisterAndSignExtend(newList, node, node.operands[1], size);

    append(newList, node, "rv_mul", [result, rhs, result]);
    riscv64LowerEmitMask(newList, node, size, result, node.operands[1]);
    append(newList, node, `rv_${BRANCH_OPCODES[condition]}`, [result, node.operands[2]]);
  }

  function emitOverflow(newList: Node[], node: Instruction, operation: string, size: string): void {
    const operands = fourOperands(node);
    const tmp1 = riscv64LowerOperandIntoRegisterAndSignExtend(newList, node, operands[0], size);
    const tmp2 = riscv64LowerOperandIntoRegisterAndSignExtend(newList, node, operands[1], size);

    append(newList, node, `rv_${operation}`, [tmp1, tmp2, tmp1]);
    riscv64LowerEmitMask(newList, node, size, tmp1, operands[2]);

    append(newList, node, "rv_sext.w", [tmp1, tmp2]);
    append(newList, node, "rv_bne", [tmp1, tmp2, operands[3]]);
  }

  return applyRules(list, [
    [/^b(b|i|p|q)(eq|neq|a|aeq|b|beq|gt|gteq|lt|lteq)$/, emitGeneric],
    [/^b(add|sub)(i|p|q)(z|nz|s)$/, emitAddition],
    [/^bmul(i)(z|nz|s)$/, emitMultiplication],
    [/^b(add|sub|mul)(i)o$/, emitOverflow],
  ]);
}

function precisionSuffix(precision: string): string {
  return precision === "f" ? "s" : "d";
}

function riscv64LowerFPOperation(list: readonly Node[], codeOrigin: CodeOrigin): Node[] {
  const isFP = (type: string) => type === "f" || type === "d";
  const registerType = (type: string) => (isFP(type) ? "FPRegisterID" : "RegisterID");
  const widthSuffix = (precision: string) => (precision === "f" ? "w" : "d");

  function emitLoadOperation(newList: Node[], node: Instruction, precision: string): void {
    riscv64ValidateOperands(node.operands, "Address, FPRegisterID");
    append(newList, node, `rv_fl${widthSuffix(precision)}`, node.operands);
  }

  function emitStoreOperation(newList: Node[], node: Instruction, precision: string): void {
    riscv64ValidateOperands(node.operands, "FPRegisterID, Address");
    append(newList, node, `rv_fs${widthSuffix(precision)}`, node.operands);
  }

  function emitMoveOperation(newList: Node[], node: Instruction, precision: string): void {
    riscv64ValidateOperands(node.operands, "FPRegisterID, FPRegisterID");
    append(newList, node, `rv_fmv.${precisionSuffix(precision)}`, node.operands);
  }

  function emitCopyOperation(newList: Node[], node: Instruction, sourceType: string, destinationType: string): void {
    riscv64ValidateOperands(node.operands, `${registerType(sourceType)}, ${registerType(destinationType)}`);
    const fmvOpcode = isFP(destinationType) ? `rv_fmv.${widthSuffix(destinationType)}.x` : `rv_fmv.x.${widthSuffix(sourceType)}`;
    append(newList, node, fmvOpcode, node.operands);
  }

  function emitComputationalOperation(newList: Node[], node: Instruction, operation: string, precision: string): void {
    riscv64ValidateOperands(node.operands, "FPRegisterID, FPRegisterID");
    let operands = node.operands;
    if (operation === "add" || operation === "mul") operands = [operands[0], operands[1], operands[1]];
    else if (operation === "sub" || operation === "div") operands = [operands[1], operands[0], operands[1]];
    append(newList, node, `rv_f${operation}.${precisionSuffix(precision)}`, operands);
  }

  function emitBitwiseOperation(newList: Node[], node: Instruction, operation: string, precision: string): void {
    riscv64ValidateOperands(node.operands, "FPRegisterID, FPRegisterID");
    const suffix = widthSuffix(precision);

    const tmp1 = new Tmp(node.codeOrigin, "gpr");
    const tmp2 = new Tmp(node.codeOrigin, "gpr");
    append(newList, node, `rv_fmv.x.${suffix}`, [node.operands[0], tmp1]);
    append(newList, node, `rv_fmv.x.${suffix}`, [node.operands[1], tmp2]);
    append(newList, node, `rv_${operation}`, [tmp1, tmp2, tmp2]);
    append(newList, node, `rv_fmv.${suffix}.x`, [tmp2, node.operands[1]]);
  }

  function emitRoundingOperation(newList: Node[], node: Instruction, operation: string, precision: string): void {
    riscv64ValidateOperands(node.operands, "FPRegisterID, FPRegisterID");

    const from = node.operands[0];
    const to = node.operands[1];
    const roundingMode = new RISCV64RoundingMode(operation);
    const intSuffix = precision === "f" ? "w" : "l";
    const fpSuffix = precisionSuffix(precision);

    append(newList, node, `rv_fmv.${fpSuffix}`, [from, to]);
    const tmp = new Tmp(node.codeOrigin, "gpr");
    append(newList, node, `rv_fclass.${fpSuffix}`, [from, tmp]);
    append(newList, node, "rv_andi", [tmp, immediate(node, 0x381), tmp]);
    const returnLabel = LocalLabel.unique(codeOrigin, "return_exotic_float");
    append(newList, node, "rv_bnez", [tmp, new LocalLabelReference(node.codeOrigin, returnLabel)]);
    append(newList, node, `rv_fcvt.${intSuffix}.${fpSuffix}`, [from, tmp, roundingMode]);
    append(newList, node, `rv_fcvt.${fpSuffix}.${intSuffix}`, [tmp, to]);
    newList.push(returnLabel);
  }

  function emitConversionOperation(
    newList: Node[],
    node: Instruction,
    sourceType: string,
    destinationType: string,
    signedness: string,
  ): void {
    riscv64ValidateOperands(node.operands, `${registerType(sourceType)}, ${registerType(destinationType)}`);
    const suffix = (type: string) => (isFP(type) ? precisionSuffix(type) : (type === "i" ? "w" : "l") + (signedness === "s" ? "" : "u"));
    const operands = node.opcode.startsWith("truncate") ? [...node.operands, new RISCV64RoundingMode("truncate")] : node.operands;
    append(newList, node, `rv_fcvt.${suffix(destinationType)}.${suffix(sourceType)}`, operands);
  }

  return applyRules(list, [
    [/^load(f|d)$/, emitLoadOperation],
    [/^store(f|d)$/, emitStoreOperation],
    [/^move(d)$/, emitMoveOperation],
    [/^f(i|p|q|f|d)2(i|p|q|f|d)$/, emitCopyOperation],
    [/^(add|sub|mul|div|sqrt|abs|neg)(f|d)$/, emitComputationalOperation],
    [/^(and|or)(f|d)$/, emitBitwiseOperation],
    [/^(floor|ceil|round|truncate)(f|d)$/, emitRoundingOperation],
    [/^truncate(f|d)2(i|q)(s?)$/, emitConversionOperation],
    [/^c(i|q|f|d)2(f|d)(s?)$/, emitConversionOperation],
  ]);
}

function riscv64LowerFPCompare(list: readonly Node[]): Node[] {
  function emitCompare(newList: Node[], node: Instruction, precision: string, compareOp: string, lhs: Node, rhs: Node): void {
    append(newList, node, `rv_${compareOp}.${precisionSuffix(precision)}`, [lhs, rhs, node.operands[2]]);
  }

  function emit(newList: Node[], node: Instruction, precision: string, condition: string): void {
    riscv64ValidateOperands(node.operands, "FPRegisterID, FPRegisterID, RegisterID");
    const operands = node.operands;

    switch (condition) {
      case "eq":
      case "equn":
        return emitCompare(newList, node, precision, "feq", operands[0], operands[1]);
      case "neq":
      case "nequn":
        emitCompare(newList, node, precision, "feq", operands[0], operands[1]);
        append(newList, node, "rv_xori", [operands[2], immediate(node, 1), operands[2]]);
        return;
      case "gt":
        return emitCompare(newList, node, precision, "flt", operands[1], operands[0]);
      case "gteq":
        return emitCompare(newList, node, precision, "fle", operands[1], operands[0]);
      case "lt":
        return emitCompare(newList, node, precision, "flt", operands[0], operands[1]);
      case "lteq":
        return emitCompare(newList, node, precision, "fle", operands[0], operands[1]);
    }
  }

  return applyRules(list, [[/^c(f|d)(eq|equn|neq|nequn|gt|gteq|lt|lteq)$/, emit]]);
}

function riscv64LowerFPBranch(list: readonly Node[]): Node[] {
  function emitBranchForUnordered(newList: Node[], node: Instruction, precision: string): void {
    const tmp1 = new Tmp(node.codeOrigin, "gpr");
    const tmp2 = new Tmp(node.codeOrigin, "gpr");

    append(newList, node, `rv_fclass.${precisionSuffix(precision)}`, [node.operands[0], tmp1]);
    append(newList, node, `rv_fclass.${precisionSuffix(precision)}`, [node.operands[1], tmp2]);
    append(newList, node, "rv_or", [tmp1, tmp2, tmp2]);
    append(newList, node, "rv_andi", [tmp2, immediate(node, 0x300), tmp2]);
    append(newList, node, "rv_bnez", [tmp2, node.operands[2]]);
  }

  function emitBranchForTest(
    newList: Node[],
    node: Instruction,
    precision: string,
    testOpcode: string,
    lhs: Node,
    rhs: Node,
    branchOpcode: string,
  ): void {
    const tmp = new Tmp(node.codeOrigin, "gpr");
    append(newList, node, `rv_${testOpcode}.${precisionSuffix(precision)}`, [lhs, rhs, tmp]);
    append(newList, node, `rv_${branchOpcode}`, [tmp, node.operands[2]]);
  }

  function emit(newList: Node[], node: Instruction, precision: string, condition: string): void {
    riscv64ValidateOperands(node.operands, "FPRegisterID, FPRegisterID, LocalLabelReference");
    const operands = node.operands;

    if (condition.endsWith("un")) emitBranchForUnordered(newList, node, precision);

    switch (condition) {
      case "eq":
      case "equn":
        return emitBranchForTest(newList, node, precision, "feq", operands[0], operands[1], "bnez");
      case "neq":
      case "nequn":
        return emitBranchForTest(newList, node, precision, "feq", operands[0], operands[1], "beqz");
      case "gt":
      case "gtun":
        return emitBranchForTest(newList, node, precision, "flt", operands[1], operands[0], "bnez");
      case "gteq":
      case "gtequn":
        return emitBranchForTest(newList, node, precision, "fle", operands[1], operands[0], "bnez");
      case "lt":
      case "ltun":
        return emitBranchForTest(newList, node, precision, "flt", operands[0], operands[1], "bnez");
      case "lteq":
      case "ltequn":
        return emitBranchForTest(newList, node, precision, "fle", operands[0], operands[1], "bnez");
    }
  }

  return applyRules(list, [[/^b(f|d)(eq|neq|gt|gteq|lt|lteq|equn|nequn|gtun|gtequn|ltun|ltequn)$/, emit]]);
}

function riscv64GenerateWASMPlaceholders(list: readonly Node[]): Node[] {
  function emit(newList: Node[], node: Instruction): void {
    newList.push(new Instruction(node.codeOrigin, "rv_ebreak", [], `WebAssembly placeholder for opcode ${node.opcode}`));
  }

  return applyRules(list, [[/^(loadlinkacq[bhiq]|storecondrel[bhiq]|loadv|storev)$/, emit]]);
}

function getModifiedListRISCV64({ list, codeOrigin }: Sequence): readonly Node[] {
  const isValidAddress = (address: Node) => address instanceof Address && !riscv64RequiresLoad(address);
  let result = runPasses(list, [riscDropTags, riscLowerMalformedAddresses(() => isValidAddress)]);
  result = riscv64LowerMisplacedAddresses(result);
  result = runPasses(result, [riscLowerMisplacedAddresses]);
  result = riscv64LowerAddressLoads(result);

  result = runPasses(result, [riscLowerMisplacedImmediates(["storeb", "storeh", "storei", "storep", "storeq"])]);
  result = runPasses(result, [riscLowerMalformedImmediates(isIImmediate, isIImmediate)]);
  result = riscv64LowerImmediateSubtraction(result);

  result = riscv64LowerOperation(result, codeOrigin);
  result = riscv64LowerTest(result);
  result = riscv64LowerCompare(result);
  result = riscv64LowerBranch(result);

  result = riscv64LowerFPOperation(result, codeOrigin);
  result = riscv64LowerFPCompare(result);
  result = riscv64LowerFPBranch(result);

  result = riscv64GenerateWASMPlaceholders(result);

  return assignRegistersToTemporaries(result, { gpr: RISCV64_EXTRA_GPRS, fpr: RISCV64_EXTRA_FPRS });
}

/** Writes an rv_ instruction, whose operands must have one of the `expected` types. `order` has their indices as RISC-V writes them. */
function format(order: number[], ...expected: string[]): (node: Instruction) => void {
  return ({ opcode, operands }) => {
    riscv64ValidateOperands(operands, ...expected);
    let text = opcode.slice("rv_".length);
    for (let i = 0; i < operands.length; ++i) text += (i === 0 ? " " : ", ") + riscv64Operand(operands[order[i]]);
    asm.puts(text);
  };
}

function lowerLoadImmediate({ operands }: Instruction): void {
  riscv64ValidateOperands(operands, "Immediate, RegisterID");
  asm.puts(`li ${riscv64Operand(operands[1])}, ${operands[0].dump()}`);
}

const lowerImmediateOperation = format([2, 0, 1], "RegisterID, Immediate, RegisterID");

function lowerImmediateShift(node: Instruction): void {
  const amount = immediateValue(node.operands[1]);
  if (amount < 0n || amount > (node.opcode.endsWith("w") ? 31n : 63n)) throw new Error("Invalid shift-amount immediate");
  lowerImmediateOperation(node);
}

// Only the instructions that the passes above make: an .asm file cannot name an rv_ opcode.
const RISCV64_INSTRUCTIONS: [pattern: RegExp, lower: (node: Instruction) => void][] = [
  // I and M instructions
  [/^rv_(jr|jalr)$/, format([0], "RegisterID")],
  [/^rv_(call|tail)$/, format([0], "LabelReference", "LocalLabelReference")],
  [/^rv_(la|lla)$/, format([1, 0], "LabelReference, RegisterID")],
  [/^rv_mv$/, format([1, 0], "RegisterID, RegisterID")],
  [/^rv_li$/, lowerLoadImmediate],
  [/^rv_l(b|bu|h|hu|w|wu|d)$/, format([1, 0], "Address, RegisterID")],
  [/^rv_s(b|h|w|d)$/, format([0, 1], "RegisterID, Address")],
  [/^rv_(addw?|subw?|and|or|xor|s(ll|rl|ra)w?|mulw?|divu?w?|remu?w?)$/, format([2, 0, 1], "RegisterID, RegisterID, RegisterID")],
  [/^rv_(addiw?|(and|or|xor)i)$/, lowerImmediateOperation],
  [/^rv_(sll|srl|sra)iw?$/, lowerImmediateShift],
  [/^rv_(negw?|not|sext\.w)$/, format([1, 0], "RegisterID, RegisterID")],
  // FIXME: As in riscv64.rb this matches rv_sltz too, so tbs, tis, tps and tqs are rejected.
  [/^rv_slt/, format([2, 0, 1], "RegisterID, RegisterID, RegisterID")],
  [/^rv_(seqz|snez|sltz|sgtz)$/, format([1, 0], "RegisterID, RegisterID")],
  [
    /^rv_b(eq|ne|gt|ge|gtu|geu|lt|le|ltu|leu)$/,
    format([0, 1, 2], "RegisterID, RegisterID, LocalLabelReference", "RegisterID, RegisterID, LabelReference"),
  ],
  [/^rv_b(eqz|nez|lez|ltz|gez|gtz)$/, format([0, 1], "RegisterID, LocalLabelReference")],
  [/^rv_(nop|ret|ebreak)$/, format([], "")],
  [/^rv_fence$/, format([0, 1], "RISCV64MemoryOrdering, RISCV64MemoryOrdering")],
  // D and F instructions
  [/^rv_fl(w|d)$/, format([1, 0], "Address, FPRegisterID")],
  [/^rv_fs(w|d)$/, format([0, 1], "FPRegisterID, Address")],
  [/^rv_fmv\.(s|d)$/, format([1, 0], "FPRegisterID, FPRegisterID")],
  [/^rv_fmv\.(x|w|d)\.(x|w|d)$/, format([1, 0], "RegisterID, FPRegisterID", "FPRegisterID, RegisterID")],
  [/^rv_f(add|sub|mul|div)\.(s|d)$/, format([2, 0, 1], "FPRegisterID, FPRegisterID, FPRegisterID")],
  [/^rv_f(sqrt|abs|neg)\.(s|d)$/, format([1, 0], "FPRegisterID, FPRegisterID")],
  [/^rv_f(eq|lt|le)\.(s|d)$/, format([2, 0, 1], "FPRegisterID, FPRegisterID, RegisterID")],
  [
    /^rv_fcvt\.(w|wu|l|lu|s|d)\.(w|wu|l|lu|s|d)$/,
    format([1, 0, 2], "RegisterID, FPRegisterID", "FPRegisterID, FPRegisterID", "FPRegisterID, RegisterID, RISCV64RoundingMode"),
  ],
  [/^rv_fclass\.(s|d)$/, format([1, 0], "FPRegisterID, RegisterID")],
];

const loweringFor = memoize(opcode => RISCV64_INSTRUCTIONS.find(([pattern]) => pattern.test(opcode))?.[1] ?? lowerDefault);

function lowerRISCV64(node: Instruction): void {
  loweringFor(node.opcode)(node);
}

export const backend: Backend = { getModifiedList: getModifiedListRISCV64, lowerInstruction: lowerRISCV64 };
