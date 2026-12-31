// Copyright (C) 2012-2020 Apple Inc. All rights reserved.
// Copyright (C) 2013 Digia Plc. and/or its subsidiary(-ies)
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
  AbsoluteAddress,
  Address,
  asLabelReference,
  BaseIndex,
  FPRegisterID,
  Immediate,
  immediateValue,
  Instruction,
  LabelReference,
  LocalLabel,
  LocalLabelReference,
  RegisterID,
  Sequence,
  SpecialRegister,
  valueString,
  VecRegisterID,
  type Node,
} from "./ast.ts";
import { lower, lowerDefault, type Backend } from "./backends.ts";
import { target } from "./config.ts";
import { isPowerOfTwo } from "./instructions.ts";

// GPR conventions, to match the baseline JIT:
//
// On x86-64 (windows and non-windows)
//
// rax => t0,     r0, ws0
// rdi => t6, a0
// rsi => t1, a1
// rdx => t2, a2, r1
// rcx => t3, a3
//  r8 => t4, a4
//  r9 => t7, a5
// r10 => t5,         ws1
// rbx =>                 csr0 (callee-save, wasmInstance)
// r12 =>                 csr1 (callee-save, metadataTable)
// r13 =>                 csr2 (callee-save, PB)
// r14 =>                 csr3 (callee-save, tagTypeNumber)
// r15 =>                 csr4 (callee-save, tagMask)
// rsp => sp
// rbp => cfr
// r11 =>                       (scratch)

type IntKind = "byte" | "half" | "int" | "ptr" | "quad";
type FPKind = "float" | "double";
type Kind = IntKind | FPKind | "vector";
type Operands = readonly Node[];

const X64_SCRATCH_REGISTER = new SpecialRegister("r11");
const X64_SCRATCH_FPR = new SpecialRegister("xmm7");

interface GPR {
  readonly byte: string;
  readonly half: string;
  readonly int: string;
  readonly quad: string;
  readonly supports8Bit: boolean;
}

const X86_GPRS = new Map<string, GPR>([
  ["t0", { byte: "%al", half: "%ax", int: "%eax", quad: "%rax", supports8Bit: true }],
  ["t6", { byte: "%dil", half: "%di", int: "%edi", quad: "%rdi", supports8Bit: true }],
  ["t1", { byte: "%sil", half: "%si", int: "%esi", quad: "%rsi", supports8Bit: true }],
  ["t2", { byte: "%dl", half: "%dx", int: "%edx", quad: "%rdx", supports8Bit: true }],
  ["t3", { byte: "%cl", half: "%cx", int: "%ecx", quad: "%rcx", supports8Bit: true }],
  ["t4", { byte: "%r8b", half: "%r8w", int: "%r8d", quad: "%r8", supports8Bit: false }],
  ["t5", { byte: "%r10b", half: "%r10w", int: "%r10d", quad: "%r10", supports8Bit: false }],
  ["t7", { byte: "%r9b", half: "%r9w", int: "%r9d", quad: "%r9", supports8Bit: false }],
  ["csr0", { byte: "%bl", half: "%bx", int: "%ebx", quad: "%rbx", supports8Bit: true }],
  ["csr1", { byte: "%r12b", half: "%r12w", int: "%r12d", quad: "%r12", supports8Bit: false }],
  ["csr2", { byte: "%r13b", half: "%r13w", int: "%r13d", quad: "%r13", supports8Bit: false }],
  ["csr3", { byte: "%r14b", half: "%r14w", int: "%r14d", quad: "%r14", supports8Bit: false }],
  ["csr4", { byte: "%r15b", half: "%r15w", int: "%r15d", quad: "%r15", supports8Bit: false }],
  ["cfr", { byte: "%bpl", half: "%bp", int: "%ebp", quad: "%rbp", supports8Bit: true }],
  ["sp", { byte: "%spl", half: "%sp", int: "%esp", quad: "%rsp", supports8Bit: true }],
]);

const X86_FPRS = new Map([
  ["ft0", "%xmm0"],
  ["ft1", "%xmm1"],
  ["ft2", "%xmm2"],
  ["ft3", "%xmm3"],
  ["ft4", "%xmm4"],
  ["ft5", "%xmm5"],
  ["ft6", "%xmm6"],
  ["ft7", "%xmm7"],
]);

function badOperand(operand: Node | undefined, expected: string): Error {
  return new Error(`Expected ${expected} on X86-64 but got ${operand === undefined ? "nothing" : `'${operand.dump()}'`}`);
}

function x86GPR(operand: Node): GPR {
  const gpr = operand instanceof RegisterID ? X86_GPRS.get(operand.name) : undefined;
  if (gpr === undefined) throw badOperand(operand, "a general-purpose register");
  return gpr;
}

function supports8BitOnX86(operand: Node): boolean {
  return operand.isAddress() || x86GPR(operand).supports8Bit;
}

function x86Operand(operand: Node, kind: Kind): string {
  if (operand instanceof RegisterID) {
    const gpr = x86GPR(operand);
    if (kind === "ptr" || kind === "quad") return gpr.quad;
    if (kind === "int") return gpr.int;
    if (kind === "byte") return gpr.byte;
    if (kind === "half") return gpr.half;
  } else if (operand instanceof Immediate) {
    return `$${operand.value}`;
  } else if (operand instanceof Address || operand instanceof BaseIndex || operand instanceof AbsoluteAddress) {
    return x86AddressOperand(operand, "ptr");
  } else if (operand instanceof FPRegisterID) {
    const fpr = X86_FPRS.get(operand.name);
    if (fpr !== undefined && (kind === "float" || kind === "double" || kind === "vector")) return fpr;
  } else if (operand instanceof VecRegisterID) {
    // FIXME: x86.rb has 'v5' where it means 'v4', so v5 is xmm4 and v4 is nothing. Fix both files together.
    if (operand.name === "v5") return "%xmm4";
    if (operand.name !== "v4") return `%xmm${operand.name[1]}`;
  } else if (operand instanceof SpecialRegister) {
    if (kind === "half") return `%${operand.name}w`;
    if (kind === "int") return `%${operand.name}d`;
    if (kind !== "byte" && kind !== "vector") return `%${operand.name}`;
  } else if (operand instanceof LocalLabelReference) {
    return operand.asmLabel();
  }
  throw badOperand(operand, `an operand of kind ${kind}`);
}

function x86AddressOperand(operand: Node, addressKind: Kind): string {
  if (operand instanceof Address) return `${valueString(operand.offset)}(${x86Operand(operand.base, addressKind)})`;
  if (operand instanceof BaseIndex) {
    const { offset, base, index } = operand;
    return `${valueString(offset)}(${x86Operand(base, addressKind)}, ${x86Operand(index, addressKind)}, ${operand.scaleValue()})`;
  }
  if (operand instanceof AbsoluteAddress) return valueString(operand.address);
  throw badOperand(operand, "an address");
}

function x86CallOperand(operand: Node): string {
  if (operand instanceof LocalLabelReference || operand instanceof LabelReference) return operand.asmLabel();
  if (operand instanceof Immediate) return `${operand.value}`;
  if (operand instanceof VecRegisterID) throw badOperand(operand, "the target of a call or jump");
  return `*${x86Operand(operand, "ptr")}`;
}

function emitX86LabelAddress(label: LabelReference, dst: Node): void {
  // FIXME: Implement this on platforms that aren't Mach-O.
  // https://bugs.webkit.org/show_bug.cgi?id=175104
  asm.puts(`${target.platform === "Windows" ? "lea" : "movq"} ${label.asmLabel()}@GOTPCREL(%rip), ${x86Operand(dst, "ptr")}`);
}

function x86LoadOperand(operand: Node, kind: Kind, dst: Node): string {
  if (!(operand instanceof LabelReference)) return x86Operand(operand, kind);
  emitX86LabelAddress(operand, dst);
  return `${operand.offset}(${x86Operand(dst, "ptr")})`;
}

function asmLabel(operand: Node): string {
  return asLabelReference(operand).asmLabel();
}

function localAsmLabel(operand: Node): string {
  if (!(operand instanceof LocalLabelReference)) throw badOperand(operand, "a local label");
  return operand.asmLabel();
}

function isZero(operand: Node): boolean {
  return operand instanceof Immediate && operand.value === 0n;
}

/** Ruby's `a == b`. Its passes copy an Address, a BaseIndex and a label reference, so two of those are never equal. */
function isSameOperand(a: Node, b: Node): boolean {
  if (a instanceof Immediate) return b instanceof Immediate && a.value === b.value;
  return a === b && (a.isRegister() || a instanceof AbsoluteAddress);
}

function expectRegisters(a: Node, b: Node): void {
  if (!(a instanceof RegisterID)) throw badOperand(a, "a general-purpose register");
  if (!(b instanceof RegisterID)) throw badOperand(b, "a general-purpose register");
}

function expectT0(operand: Node): void {
  if (!(operand instanceof RegisterID && operand.name === "t0")) throw new Error("first operand must be t0");
}

function validX86Immediate(value: bigint): boolean {
  return value >= -0x80000000n && value <= 0x7fffffffn;
}

function getModifiedListX86_64({ list }: Sequence): readonly Node[] {
  const newList: Node[] = [];
  for (let index = 0; index < list.length; ++index) {
    const node = list[index];
    let newNode = node;
    if (node instanceof Instruction && node.opcode !== "move") {
      const operands = node.operands;
      for (let i = 0; i < operands.length; ++i) {
        const operand = operands[i];
        if (!operand.isImmediate() || validX86Immediate(immediateValue(operand))) continue;
        if (newNode !== node) throw new Error(`Attempt to use scratch register twice at ${operand.codeOrigin}`);
        newList.push(new Instruction(operand.codeOrigin, "move", [operand, X64_SCRATCH_REGISTER]));
        newNode = node.cloneWithNewOperands(operands.with(i, X64_SCRATCH_REGISTER));
      }
    }
    newList.push(newNode);
  }
  return newList;
}

function x86Operands(operands: Operands, kind0: Kind, kind1?: Kind, kind2?: Kind): string {
  const expected = kind1 === undefined ? 1 : kind2 === undefined ? 2 : 3;
  if (operands.length !== expected) throw new Error(`Expected ${expected} operands, but got ${operands.length}`);
  let result = x86Operand(operands[0], kind0);
  if (kind1 !== undefined) result += `, ${x86Operand(operands[1], kind1)}`;
  if (kind2 !== undefined) result += `, ${x86Operand(operands[2], kind2)}`;
  return result;
}

function x86LoadOperands(operands: Operands, srcKind: Kind, dstKind: Kind): string {
  return `${x86LoadOperand(operands[0], srcKind, operands[1])}, ${x86Operand(operands[1], dstKind)}`;
}

function x86Suffix(kind: IntKind | FPKind): string {
  switch (kind) {
    case "byte":
      return "b";
    case "half":
      return "w";
    case "int":
      return "l";
    case "ptr":
    case "quad":
      return "q";
    case "float":
      return "ss";
    case "double":
      return "sd";
  }
}

function emitX86Lea(src: Node, dst: Node, kind: IntKind): void {
  if (src instanceof LabelReference) {
    emitX86LabelAddress(src, dst);
    if (src.offset !== 0n) asm.puts(`add${x86Suffix(kind)} $${src.offset}, ${x86Operand(dst, kind)}`);
  } else {
    asm.puts(`lea${x86Suffix(kind)} ${x86AddressOperand(src, kind)}, ${x86Operand(dst, kind)}`);
  }
}

function handleX86OpWithNumOperands(operands: Operands, opcode: string, kind: IntKind | FPKind, numOperands: number): void {
  if (numOperands === 3) {
    if (isSameOperand(operands[0], operands[2])) {
      asm.puts(`${opcode} ${x86Operand(operands[1], kind)}, ${x86Operand(operands[2], kind)}`);
    } else if (isSameOperand(operands[1], operands[2])) {
      asm.puts(`${opcode} ${x86Operand(operands[0], kind)}, ${x86Operand(operands[2], kind)}`);
    } else {
      asm.puts(`mov${x86Suffix(kind)} ${x86Operand(operands[0], kind)}, ${x86Operand(operands[2], kind)}`);
      asm.puts(`${opcode} ${x86Operand(operands[1], kind)}, ${x86Operand(operands[2], kind)}`);
    }
  } else {
    asm.puts(`${opcode} ${x86Operand(operands[0], kind)}, ${x86Operand(operands[1], kind)}`);
  }
}

function handleX86Op(operands: Operands, opcode: string, kind: IntKind | FPKind): void {
  handleX86OpWithNumOperands(operands, opcode, kind, operands.length);
}

function handleX86Shift(operands: Operands, opcode: string, kind: IntKind): void {
  if (operands[0] instanceof Immediate || x86GPR(operands[0]).quad === "%rcx") {
    asm.puts(`${opcode} ${x86Operand(operands[0], "byte")}, ${x86Operand(operands[1], kind)}`);
  } else {
    asm.puts(`xchgq ${x86Operand(operands[0], "ptr")}, %rcx`);
    const destIndex = x86GPR(operands[1]).quad === "%rcx" ? 0 : 1;
    asm.puts(`${opcode} %cl, ${x86Operand(operands[destIndex], kind)}`);
    asm.puts(`xchgq ${x86Operand(operands[0], "ptr")}, %rcx`);
  }
}

function handleX86FPCompare(operands: Operands, kind: FPKind, order: "normal" | "reverse"): void {
  const left = x86Operand(operands[0], "double");
  const right = x86Operand(operands[1], "double");
  asm.puts(`ucomi${x86Suffix(kind)} ${order === "normal" ? `${right}, ${left}` : `${left}, ${right}`}`);
}

function handleX86FPBranch(operands: Operands, kind: FPKind, branchOpcode: string, order: "normal" | "reverse"): void {
  handleX86FPCompare(operands, kind, order);
  asm.puts(`${branchOpcode} ${asmLabel(operands[2])}`);
}

function handleX86IntCompare(operands: Operands, isEquality: boolean, kind: IntKind): void {
  if (isEquality && isZero(operands[0]) && operands[1] instanceof RegisterID) {
    asm.puts(`test${x86Suffix(kind)} ${x86Operand(operands[1], kind)}, ${x86Operand(operands[1], kind)}`);
  } else if (isEquality && isZero(operands[1]) && operands[0] instanceof RegisterID) {
    asm.puts(`test${x86Suffix(kind)}  ${x86Operand(operands[0], kind)}, ${x86Operand(operands[0], kind)}`);
  } else {
    asm.puts(`cmp${x86Suffix(kind)} ${x86Operand(operands[1], kind)}, ${x86Operand(operands[0], kind)}`);
  }
}

function handleX86IntBranch(operands: Operands, branchOpcode: string, kind: IntKind): void {
  handleX86IntCompare(operands, branchOpcode === "je" || branchOpcode === "jne", kind);
  asm.puts(`${branchOpcode} ${asmLabel(operands[2])}`);
}

function handleX86Set(setOpcode: string, operand: Node): void {
  if (supports8BitOnX86(operand)) {
    asm.puts(`${setOpcode} ${x86Operand(operand, "byte")}`);
    asm.puts(`movzbl ${x86Operand(operand, "byte")}, ${x86Operand(operand, "int")}`);
  } else {
    asm.puts(`xchgq ${x86Operand(operand, "ptr")}, %rax`);
    asm.puts(`${setOpcode} %al`);
    asm.puts("movzbl %al, %eax");
    asm.puts(`xchgq ${x86Operand(operand, "ptr")}, %rax`);
  }
}

function handleX86IntCompareSet(operands: Operands, setOpcode: string, kind: IntKind): void {
  handleX86IntCompare(operands, setOpcode === "sete" || setOpcode === "setne", kind);
  handleX86Set(setOpcode, operands[2]);
}

function handleX86FPCompareSet(
  { codeOrigin, operands }: Instruction,
  kind: FPKind,
  setOpcode: "eq" | "nequn" | `set${string}`,
  order: "normal" | "reverse" = "normal",
): void {
  if (setOpcode !== "eq" && setOpcode !== "nequn") {
    handleX86FPCompare(operands, kind, order);
    handleX86Set(setOpcode, operands[2]);
  } else if (isSameOperand(operands[0], operands[1])) {
    handleX86FPCompare(operands, kind, "normal");
    handleX86Set(setOpcode === "eq" ? "setnp" : "setp", operands[2]);
  } else {
    const isUnordered = LocalLabel.unique(codeOrigin, "isUnordered");
    asm.puts(`movq ${setOpcode === "eq" ? "$0" : "$1"}, ${x86Operand(operands[2], "quad")}`);
    handleX86FPCompare(operands, kind, "normal");
    asm.puts(`jp ${new LocalLabelReference(codeOrigin, isUnordered).asmLabel()}`);
    handleX86Set(setOpcode === "eq" ? "sete" : "setne", operands[2]);
    lower(isUnordered);
  }
}

function handleX86Test(operands: Operands, kind: IntKind): void {
  if (operands.length !== 2 && operands.length !== 3) throw new Error(`Expected 2 or 3 operands, but got ${operands.length}`);
  const value = x86Operand(operands[0], kind);
  const mask = operands.length === 3 ? operands[1] : undefined;
  if (mask === undefined || (mask instanceof Immediate && mask.value === -1n)) {
    if (operands[0] instanceof RegisterID) asm.puts(`test${x86Suffix(kind)} ${value}, ${value}`);
    else asm.puts(`cmp${x86Suffix(kind)} $0, ${value}`);
  } else {
    asm.puts(`test${x86Suffix(kind)} ${x86Operand(mask, kind)}, ${value}`);
  }
}

function handleX86BranchTest(operands: Operands, branchOpcode: string, kind: IntKind): void {
  handleX86Test(operands, kind);
  asm.puts(`${branchOpcode} ${asmLabel(operands[operands.length - 1])}`);
}

function handleX86SetTest(operands: Operands, setOpcode: string, kind: IntKind): void {
  handleX86Test(operands, kind);
  handleX86Set(setOpcode, operands[operands.length - 1]);
}

function handleX86OpBranch(operands: Operands, opcode: string, branchOpcode: string, kind: IntKind): void {
  if (operands.length !== 3 && operands.length !== 4) throw new Error(`Expected 3 or 4 operands, but got ${operands.length}`);
  handleX86OpWithNumOperands(operands, opcode, kind, operands.length - 1);
  asm.puts(`${branchOpcode} ${asmLabel(operands[operands.length - 1])}`);
}

function handleX86SubBranch(operands: Operands, branchOpcode: string, kind: IntKind): void {
  if (operands.length === 4 && isSameOperand(operands[1], operands[2])) {
    asm.puts(`neg${x86Suffix(kind)} ${x86Operand(operands[2], kind)}`);
    asm.puts(`add${x86Suffix(kind)} ${x86Operand(operands[0], kind)}, ${x86Operand(operands[2], kind)}`);
    asm.puts(`${branchOpcode} ${asmLabel(operands[3])}`);
  } else {
    handleX86OpBranch(operands, `sub${x86Suffix(kind)}`, branchOpcode, kind);
  }
}

function handleX86Add(operands: Operands, kind: IntKind): void {
  const suffix = x86Suffix(kind);
  if (operands.length === 3 && isSameOperand(operands[1], operands[2])) {
    if (!isZero(operands[0])) asm.puts(`add${suffix} ${x86Operand(operands[0], kind)}, ${x86Operand(operands[2], kind)}`);
  } else if (operands.length === 3 && operands[0] instanceof Immediate) {
    expectRegisters(operands[1], operands[2]);
    if (operands[0].value === 0n) asm.puts(`mov${suffix} ${x86Operand(operands[1], kind)}, ${x86Operand(operands[2], kind)}`);
    else asm.puts(`lea${suffix} ${operands[0].value}(${x86Operand(operands[1], kind)}), ${x86Operand(operands[2], kind)}`);
  } else if (operands.length === 3 && operands[0] instanceof RegisterID) {
    expectRegisters(operands[1], operands[2]);
    if (operands[0] === operands[2]) asm.puts(`add${suffix} ${x86Operand(operands[1], kind)}, ${x86Operand(operands[2], kind)}`);
    else asm.puts(`lea${suffix} (${x86Operand(operands[0], kind)}, ${x86Operand(operands[1], kind)}), ${x86Operand(operands[2], kind)}`);
  } else if (!isZero(operands[0])) {
    asm.puts(`add${suffix} ${x86Operands(operands, kind, kind)}`);
  }
}

function handleX86Sub(operands: Operands, kind: IntKind): void {
  const suffix = x86Suffix(kind);
  if (operands.length === 3) {
    if (isZero(operands[1])) {
      expectRegisters(operands[0], operands[2]);
      if (operands[0] !== operands[2]) asm.puts(`mov${suffix} ${x86Operand(operands[0], kind)}, ${x86Operand(operands[2], kind)}`);
      return;
    }
    if (isSameOperand(operands[1], operands[2])) {
      asm.puts(`neg${suffix} ${x86Operand(operands[2], kind)}`);
      if (!isZero(operands[0])) asm.puts(`add${suffix} ${x86Operand(operands[0], kind)}, ${x86Operand(operands[2], kind)}`);
      return;
    }
  }

  if (operands.length === 2 && isZero(operands[0])) return;

  handleX86Op(operands, `sub${suffix}`, kind);
}

function handleX86Mul(operands: Operands, kind: IntKind): void {
  if (operands.length === 3 && operands[0] instanceof Immediate) {
    asm.puts(`imul${x86Suffix(kind)} ${x86Operands(operands, kind, kind, kind)}`);
  } else if (operands.length === 2 && operands[0] instanceof Immediate && isPowerOfTwo(operands[0].value)) {
    asm.puts(`sal${x86Suffix(kind)} $${operands[0].value.toString(2).length - 1}, ${x86Operand(operands[1], kind)}`);
  } else {
    handleX86Op(operands, `imul${x86Suffix(kind)}`, kind);
  }
}

function handleX86OpFP(operands: Operands, operation: "add" | "sub" | "mul" | "div", kind: FPKind): void {
  const opcode = operation + x86Suffix(kind);
  if (operands.length === 2) {
    asm.puts(`${opcode} ${x86Operand(operands[0], kind)}, ${x86Operand(operands[1], kind)}`);
  } else if (operands.length === 3) {
    asm.puts(`v${opcode} ${x86Operand(operands[1], kind)}, ${x86Operand(operands[0], kind)}, ${x86Operand(operands[2], kind)}`);
  } else {
    throw new Error(`Unexpected number of operands for floating point ${operation}: ${operands.length}`);
  }
}

function handleX86Peek(operands: Operands): void {
  asm.puts(`movq ${immediateValue(operands[0]) * 8n}(%rsp), ${x86Operand(operands[1], "ptr")}`);
}

function handleX86Poke(operands: Operands): void {
  asm.puts(`movq ${x86Operand(operands[0], "ptr")}, ${immediateValue(operands[1]) * 8n}(%rsp)`);
}

function handleMove(operands: Operands): void {
  const dst = x86Operand(operands[1], "quad");
  if (isZero(operands[0]) && operands[1] instanceof RegisterID) asm.puts(`xorq ${dst}, ${dst}`);
  else if (x86Operand(operands[0], "quad") !== dst) asm.puts(`movq ${x86Operands(operands, "quad", "quad")}`);
}

function countLeadingZeros({ codeOrigin, operands }: Instruction, kind: "int" | "quad"): void {
  const dst = operands[1];
  const srcIsNonZero = LocalLabel.unique(codeOrigin, "srcIsNonZero");
  const skipNonZeroCase = LocalLabel.unique(codeOrigin, "skipNonZeroCase");
  const zeroValue = new Immediate(codeOrigin, kind === "quad" ? 64n : 32n);
  const xorValue = new Immediate(codeOrigin, kind === "quad" ? 0x3fn : 0x1fn);
  const xor = kind === "quad" ? "xorq" : "xori";

  asm.puts(`bsr${x86Suffix(kind)} ${x86Operands(operands, kind, kind)}`);

  lower(
    new Sequence(codeOrigin, [
      new Instruction(codeOrigin, "bnz", [new LocalLabelReference(codeOrigin, srcIsNonZero)]),
      new Instruction(codeOrigin, "move", [zeroValue, dst]),
      new Instruction(codeOrigin, "jmp", [new LocalLabelReference(codeOrigin, skipNonZeroCase)]),

      srcIsNonZero,
      new Instruction(codeOrigin, xor, [xorValue, dst]),

      skipNonZeroCase,
    ]),
  );
}

function countTrailingZeros({ codeOrigin, operands }: Instruction, kind: "int" | "quad"): void {
  const dst = operands[1];
  const srcIsNonZero = LocalLabel.unique(codeOrigin, "srcIsNonZero");
  const zeroValue = new Immediate(codeOrigin, kind === "quad" ? 64n : 32n);

  asm.puts(`bsf${x86Suffix(kind)} ${x86Operands(operands, kind, kind)}`);

  lower(
    new Sequence(codeOrigin, [
      new Instruction(codeOrigin, "bnz", [new LocalLabelReference(codeOrigin, srcIsNonZero)]),
      new Instruction(codeOrigin, "move", [zeroValue, dst]),
      srcIsNonZero,
    ]),
  );
}

function truncateFloatingPointToQuad({ codeOrigin, operands }: Instruction, kind: FPKind): void {
  const [src, dst] = operands;
  const slow = LocalLabel.unique(codeOrigin, "slow");
  const done = LocalLabel.unique(codeOrigin, "done");
  const gprScratch = X64_SCRATCH_REGISTER;
  const fprScratch = X64_SCRATCH_FPR;
  const int64SignBit = new Immediate(codeOrigin, 0x8000000000000000n);
  const int64Min = new Immediate(codeOrigin, kind === "float" ? 0xdf000000n : 0xc3e0000000000000n);
  const negInt64Min = new Immediate(codeOrigin, kind === "float" ? 0x5f000000n : 0x43e0000000000000n);
  const integerSuffix = kind === "float" ? "i" : "q";
  const floatingSuffix = kind === "float" ? "f" : "d";

  lower(
    new Sequence(codeOrigin, [
      new Instruction(codeOrigin, "move", [negInt64Min, gprScratch]),
      new Instruction(codeOrigin, `f${integerSuffix}2${floatingSuffix}`, [gprScratch, fprScratch]),
      new Instruction(codeOrigin, `b${floatingSuffix}gteq`, [src, fprScratch, new LocalLabelReference(codeOrigin, slow)]),
      new Instruction(codeOrigin, `truncate${floatingSuffix}2qs`, [src, dst]),
      new Instruction(codeOrigin, "jmp", [new LocalLabelReference(codeOrigin, done)]),

      slow,
      new Instruction(codeOrigin, "move", [int64Min, gprScratch]),
      new Instruction(codeOrigin, `f${integerSuffix}2${floatingSuffix}`, [gprScratch, fprScratch]),
      new Instruction(codeOrigin, `add${floatingSuffix}`, [src, fprScratch]),
      new Instruction(codeOrigin, `truncate${floatingSuffix}2qs`, [fprScratch, dst]),
      new Instruction(codeOrigin, "move", [int64SignBit, gprScratch]),
      new Instruction(codeOrigin, "orq", [gprScratch, dst]),

      done,
    ]),
  );
}

function convertQuadToFloatingPoint({ codeOrigin, operands }: Instruction, kind: FPKind): void {
  const [src, scratch1, dst] = operands;
  const slow = LocalLabel.unique(codeOrigin, "slow");
  const done = LocalLabel.unique(codeOrigin, "done");
  const scratch2 = X64_SCRATCH_REGISTER;
  const one = new Immediate(codeOrigin, 1n);
  const floatingSuffix = kind === "float" ? "f" : "d";

  lower(
    new Sequence(codeOrigin, [
      new Instruction(codeOrigin, "btqs", [src, new LocalLabelReference(codeOrigin, slow)]),
      new Instruction(codeOrigin, `cq2${floatingSuffix}s`, [src, dst]),
      new Instruction(codeOrigin, "jmp", [new LocalLabelReference(codeOrigin, done)]),

      slow,
      new Instruction(codeOrigin, "move", [src, scratch1]),
      new Instruction(codeOrigin, "move", [src, scratch2]),
      new Instruction(codeOrigin, "urshiftq", [one, scratch1]),
      new Instruction(codeOrigin, "andq", [one, scratch2]),
      new Instruction(codeOrigin, "orq", [scratch1, scratch2]),
      new Instruction(codeOrigin, `cq2${floatingSuffix}s`, [scratch2, dst]),
      new Instruction(codeOrigin, `add${floatingSuffix}`, [dst, dst]),

      done,
    ]),
  );
}

function lowerX86_64(node: Instruction): void {
  const { codeOrigin, operands } = node;
  switch (node.opcode) {
    case "addi":
      return handleX86Add(operands, "int");
    case "addp":
      return handleX86Add(operands, "ptr");
    case "addq":
      return handleX86Add(operands, "quad");
    case "andi":
      return handleX86Op(operands, "andl", "int");
    case "andp":
      return handleX86Op(operands, "andq", "ptr");
    case "andq":
      return handleX86Op(operands, "andq", "quad");
    case "andf":
      return handleX86Op(operands, "andps", "float");
    case "andd":
      return handleX86Op(operands, "andpd", "double");
    case "lshifti":
      return handleX86Shift(operands, "sall", "int");
    case "lshiftp":
      return handleX86Shift(operands, "salq", "ptr");
    case "lshiftq":
      return handleX86Shift(operands, "salq", "quad");
    case "muli":
      return handleX86Mul(operands, "int");
    case "mulp":
      return handleX86Mul(operands, "ptr");
    case "mulq":
      return handleX86Mul(operands, "quad");
    case "negi":
      return asm.puts(`negl ${x86Operands(operands, "int")}`);
    case "negp":
      return asm.puts(`negq ${x86Operands(operands, "ptr")}`);
    case "negq":
      return asm.puts(`negq ${x86Operands(operands, "quad")}`);
    case "noti":
      return asm.puts(`notl ${x86Operands(operands, "int")}`);
    case "notq":
      return asm.puts(`notq ${x86Operands(operands, "quad")}`);
    case "ori":
      return handleX86Op(operands, "orl", "int");
    case "orp":
      return handleX86Op(operands, "orq", "ptr");
    case "orq":
      return handleX86Op(operands, "orq", "quad");
    case "orf":
      return handleX86Op(operands, "orps", "float");
    case "ord":
      return handleX86Op(operands, "orpd", "double");
    case "orh":
      return handleX86Op(operands, "orw", "half");
    case "rshifti":
      return handleX86Shift(operands, "sarl", "int");
    case "rshiftp":
      return handleX86Shift(operands, "sarq", "ptr");
    case "rshiftq":
      return handleX86Shift(operands, "sarq", "quad");
    case "urshifti":
      return handleX86Shift(operands, "shrl", "int");
    case "urshiftp":
      return handleX86Shift(operands, "shrq", "ptr");
    case "urshiftq":
      return handleX86Shift(operands, "shrq", "quad");
    case "rrotatei":
      return handleX86Shift(operands, "rorl", "int");
    case "rrotateq":
      return handleX86Shift(operands, "rorq", "quad");
    case "lrotatei":
      return handleX86Shift(operands, "roll", "int");
    case "lrotateq":
      return handleX86Shift(operands, "rolq", "quad");
    case "subi":
      return handleX86Sub(operands, "int");
    case "subp":
      return handleX86Sub(operands, "ptr");
    case "subq":
      return handleX86Sub(operands, "quad");
    case "xori":
      return handleX86Op(operands, "xorl", "int");
    case "xorp":
      return handleX86Op(operands, "xorq", "ptr");
    case "xorq":
      return handleX86Op(operands, "xorq", "quad");
    case "leap":
      return emitX86Lea(operands[0], operands[1], "ptr");
    case "pcrtoaddr":
      return asm.puts(`leaq ${asmLabel(operands[0])}(%rip), ${x86Operand(operands[1], "quad")}`);
    case "loadi":
    case "atomicloadi":
      return asm.puts(`movl ${x86LoadOperands(operands, "int", "int")}`);
    case "storei":
      return asm.puts(`movl ${x86Operands(operands, "int", "int")}`);
    case "loadis":
      return asm.puts(`movslq ${x86LoadOperands(operands, "int", "quad")}`);
    case "transferi":
      asm.puts(`movl ${x86Operand(operands[0], "int")}, ${x86Operand(X64_SCRATCH_REGISTER, "int")}`);
      asm.puts(`movl ${x86Operand(X64_SCRATCH_REGISTER, "int")}, ${x86Operand(operands[1], "int")}`);
      return;
    case "loadp":
      return asm.puts(`movq ${x86LoadOperands(operands, "ptr", "ptr")}`);
    case "storep":
      return asm.puts(`movq ${x86Operands(operands, "ptr", "ptr")}`);
    case "transferp":
      asm.puts(`movq ${x86Operand(operands[0], "ptr")}, ${x86Operand(X64_SCRATCH_REGISTER, "ptr")}`);
      asm.puts(`movq ${x86Operand(X64_SCRATCH_REGISTER, "ptr")}, ${x86Operand(operands[1], "ptr")}`);
      return;
    case "loadq":
    case "atomicloadq":
      return asm.puts(`movq ${x86LoadOperands(operands, "quad", "quad")}`);
    case "storeq":
      return asm.puts(`movq ${x86Operands(operands, "quad", "quad")}`);
    case "transferq":
      asm.puts(`movq ${x86Operand(operands[0], "quad")}, ${x86Operand(X64_SCRATCH_REGISTER, "quad")}`);
      asm.puts(`movq ${x86Operand(X64_SCRATCH_REGISTER, "quad")}, ${x86Operand(operands[1], "quad")}`);
      return;
    case "loadb":
    case "atomicloadb":
      return asm.puts(`movzbl ${x86LoadOperands(operands, "byte", "int")}`);
    case "loadbsi":
      return asm.puts(`movsbl ${x86LoadOperands(operands, "byte", "int")}`);
    case "loadbsq":
      return asm.puts(`movsbq ${x86LoadOperands(operands, "byte", "quad")}`);
    case "loadh":
    case "atomicloadh":
      return asm.puts(`movzwl ${x86LoadOperands(operands, "half", "int")}`);
    case "loadhsi":
      return asm.puts(`movswl ${x86LoadOperands(operands, "half", "int")}`);
    case "loadhsq":
      return asm.puts(`movswq ${x86LoadOperands(operands, "half", "quad")}`);
    case "storeb":
      return asm.puts(`movb ${x86Operands(operands, "byte", "byte")}`);
    case "storeh":
      return asm.puts(`movw ${x86Operands(operands, "half", "half")}`);
    case "loadf":
      return asm.puts(`movss ${x86Operands(operands, "float", "float")}`);
    case "loadd":
      return asm.puts(`movsd ${x86Operands(operands, "double", "double")}`);
    case "loadv":
      return asm.puts(`movdqu ${x86Operands(operands, "int", "double")}`);
    case "moved":
      return asm.puts(`movsd ${x86Operands(operands, "double", "double")}`);
    case "storef":
      return asm.puts(`movss ${x86Operands(operands, "float", "float")}`);
    case "stored":
      return asm.puts(`movsd ${x86Operands(operands, "double", "double")}`);
    case "storev":
      return asm.puts(`movups ${x86Operands(operands, "vector", "vector")}`);
    case "addf":
      return handleX86OpFP(operands, "add", "float");
    case "addd":
      return handleX86OpFP(operands, "add", "double");
    case "mulf":
      return handleX86OpFP(operands, "mul", "float");
    case "muld":
      return handleX86OpFP(operands, "mul", "double");
    case "subf":
      return handleX86OpFP(operands, "sub", "float");
    case "subd":
      return handleX86OpFP(operands, "sub", "double");
    case "divf":
      return handleX86OpFP(operands, "div", "float");
    case "divd":
      return handleX86OpFP(operands, "div", "double");
    case "sqrtf":
      return asm.puts(`sqrtss ${x86Operand(operands[0], "float")}, ${x86Operand(operands[1], "float")}`);
    case "sqrtd":
      return asm.puts(`sqrtsd ${x86Operand(operands[0], "double")}, ${x86Operand(operands[1], "double")}`);
    case "roundf":
      return asm.puts(`roundss $0, ${x86Operand(operands[0], "double")}, ${x86Operand(operands[1], "double")}`);
    case "roundd":
      return asm.puts(`roundsd $0, ${x86Operand(operands[0], "double")}, ${x86Operand(operands[1], "double")}`);
    case "floorf":
      return asm.puts(`roundss $1, ${x86Operand(operands[0], "double")}, ${x86Operand(operands[1], "double")}`);
    case "floord":
      return asm.puts(`roundsd $1, ${x86Operand(operands[0], "double")}, ${x86Operand(operands[1], "double")}`);
    case "ceilf":
      return asm.puts(`roundss $2, ${x86Operand(operands[0], "double")}, ${x86Operand(operands[1], "double")}`);
    case "ceild":
      return asm.puts(`roundsd $2, ${x86Operand(operands[0], "double")}, ${x86Operand(operands[1], "double")}`);
    case "truncatef":
      return asm.puts(`roundss $3, ${x86Operand(operands[0], "double")}, ${x86Operand(operands[1], "double")}`);
    case "truncated":
      return asm.puts(`roundsd $3, ${x86Operand(operands[0], "double")}, ${x86Operand(operands[1], "double")}`);
    case "truncatef2i":
      return asm.puts(`cvttss2si ${x86Operand(operands[0], "float")}, ${x86Operand(operands[1], "quad")}`);
    case "truncated2i":
      return asm.puts(`cvttsd2si ${x86Operand(operands[0], "double")}, ${x86Operand(operands[1], "quad")}`);
    case "truncatef2q":
      return truncateFloatingPointToQuad(node, "float");
    case "truncated2q":
      return truncateFloatingPointToQuad(node, "double");
    case "truncatef2is":
      return asm.puts(`cvttss2si ${x86Operand(operands[0], "float")}, ${x86Operand(operands[1], "int")}`);
    case "truncatef2qs":
      return asm.puts(`cvttss2si ${x86Operand(operands[0], "float")}, ${x86Operand(operands[1], "quad")}`);
    case "truncated2is":
      return asm.puts(`cvttsd2si ${x86Operand(operands[0], "double")}, ${x86Operand(operands[1], "int")}`);
    case "truncated2qs":
      return asm.puts(`cvttsd2si ${x86Operand(operands[0], "double")}, ${x86Operand(operands[1], "quad")}`);
    case "ci2d":
      return asm.puts(`cvtsi2sd ${x86Operand(operands[0], "quad")}, ${x86Operand(operands[1], "double")}`);
    case "ci2ds":
      return asm.puts(`cvtsi2sd ${x86Operand(operands[0], "int")}, ${x86Operand(operands[1], "double")}`);
    case "ci2fs":
      return asm.puts(`cvtsi2ss ${x86Operand(operands[0], "int")}, ${x86Operand(operands[1], "float")}`);
    case "ci2f":
      return asm.puts(`cvtsi2ss ${x86Operand(operands[0], "quad")}, ${x86Operand(operands[1], "float")}`);
    case "cq2f":
      return convertQuadToFloatingPoint(node, "float");
    case "cq2d":
      return convertQuadToFloatingPoint(node, "double");
    case "cq2fs":
      return asm.puts(`cvtsi2ssq ${x86Operand(operands[0], "quad")}, ${x86Operand(operands[1], "float")}`);
    case "cq2ds":
      return asm.puts(`cvtsi2sdq ${x86Operand(operands[0], "quad")}, ${x86Operand(operands[1], "double")}`);
    case "cd2f":
      return asm.puts(`cvtsd2ss ${x86Operands(operands, "double", "float")}`);
    case "cf2d":
      return asm.puts(`cvtss2sd ${x86Operands(operands, "float", "double")}`);
    case "bdeq":
      asm.puts(`ucomisd ${x86Operand(operands[0], "double")}, ${x86Operand(operands[1], "double")}`);
      if (isSameOperand(operands[0], operands[1])) {
        // This is just a jump ordered, which is a jnp.
        asm.puts(`jnp ${asmLabel(operands[2])}`);
      } else {
        const isUnordered = LocalLabel.unique(codeOrigin, "bdeq");
        asm.puts(`jp ${new LocalLabelReference(codeOrigin, isUnordered).asmLabel()}`);
        asm.puts(`je ${localAsmLabel(operands[2])}`);
        lower(isUnordered);
      }
      return;
    case "bdneq":
      return handleX86FPBranch(operands, "double", "jne", "normal");
    case "bdgt":
      return handleX86FPBranch(operands, "double", "ja", "normal");
    case "bdgteq":
      return handleX86FPBranch(operands, "double", "jae", "normal");
    case "bdlt":
      return handleX86FPBranch(operands, "double", "ja", "reverse");
    case "bdlteq":
      return handleX86FPBranch(operands, "double", "jae", "reverse");
    case "bdequn":
      return handleX86FPBranch(operands, "double", "je", "normal");
    case "bdnequn":
      asm.puts(`ucomisd ${x86Operand(operands[0], "double")}, ${x86Operand(operands[1], "double")}`);
      if (isSameOperand(operands[0], operands[1])) {
        // This is just a jump unordered, which is a jp.
        asm.puts(`jp ${asmLabel(operands[2])}`);
      } else {
        const isUnordered = LocalLabel.unique(codeOrigin, "bdnequn");
        const isEqual = LocalLabel.unique(codeOrigin, "bdnequn");
        asm.puts(`jp ${new LocalLabelReference(codeOrigin, isUnordered).asmLabel()}`);
        asm.puts(`je ${new LocalLabelReference(codeOrigin, isEqual).asmLabel()}`);
        lower(isUnordered);
        asm.puts(`jmp ${asmLabel(operands[2])}`);
        lower(isEqual);
      }
      return;
    case "bdgtun":
      return handleX86FPBranch(operands, "double", "jb", "reverse");
    case "bdgtequn":
      return handleX86FPBranch(operands, "double", "jbe", "reverse");
    case "bdltun":
      return handleX86FPBranch(operands, "double", "jb", "normal");
    case "bdltequn":
      return handleX86FPBranch(operands, "double", "jbe", "normal");
    case "bfeq":
      asm.puts(`ucomiss ${x86Operand(operands[0], "float")}, ${x86Operand(operands[1], "float")}`);
      if (isSameOperand(operands[0], operands[1])) {
        // This is just a jump ordered, which is a jnp.
        asm.puts(`jnp ${asmLabel(operands[2])}`);
      } else {
        const isUnordered = LocalLabel.unique(codeOrigin, "bfeq");
        asm.puts(`jp ${new LocalLabelReference(codeOrigin, isUnordered).asmLabel()}`);
        asm.puts(`je ${localAsmLabel(operands[2])}`);
        lower(isUnordered);
      }
      return;
    case "bfgt":
      return handleX86FPBranch(operands, "float", "ja", "normal");
    case "bfgteq":
      return handleX86FPBranch(operands, "float", "jae", "normal");
    case "bflt":
      return handleX86FPBranch(operands, "float", "ja", "reverse");
    case "bfgtun":
      return handleX86FPBranch(operands, "float", "jb", "reverse");
    case "bfgtequn":
      return handleX86FPBranch(operands, "float", "jbe", "reverse");
    case "bfltun":
      return handleX86FPBranch(operands, "float", "jb", "normal");
    case "bfltequn":
      return handleX86FPBranch(operands, "float", "jbe", "normal");
    case "btd2i":
      asm.puts(`cvttsd2si ${x86Operand(operands[0], "double")}, ${x86Operand(operands[1], "int")}`);
      asm.puts(`cmpl $0x80000000 ${x86Operand(operands[1], "int")}`);
      asm.puts(`je ${asmLabel(operands[2])}`);
      return;
    case "td2i":
      return asm.puts(`cvttsd2si ${x86Operand(operands[0], "double")}, ${x86Operand(operands[1], "int")}`);
    case "bcd2i":
      asm.puts(`cvttsd2si ${x86Operand(operands[0], "double")}, ${x86Operand(operands[1], "int")}`);
      asm.puts(`testl ${x86Operand(operands[1], "int")}, ${x86Operand(operands[1], "int")}`);
      asm.puts(`je ${asmLabel(operands[2])}`);
      asm.puts(`cvtsi2sd ${x86Operand(operands[1], "int")}, %xmm7`);
      asm.puts(`ucomisd ${x86Operand(operands[0], "double")}, %xmm7`);
      asm.puts(`jp ${asmLabel(operands[2])}`);
      asm.puts(`jne ${asmLabel(operands[2])}`);
      return;
    case "movdz":
      return asm.puts(`xorpd ${x86Operand(operands[0], "double")}, ${x86Operand(operands[0], "double")}`);
    case "pop":
      for (const op of operands) asm.puts(`pop ${x86Operand(op, "ptr")}`);
      return;
    case "popv":
      for (const op of operands) {
        asm.puts(`movdqu (%rsp), ${x86Operand(op, "vector")}`);
        asm.puts("add $16, %rsp");
      }
      return;
    case "push":
      for (const op of operands) asm.puts(`push ${x86Operand(op, "ptr")}`);
      return;
    case "pushv":
      for (const op of operands) {
        asm.puts("sub $16, %rsp");
        asm.puts(`movdqu ${x86Operand(op, "vector")}, (%rsp)`);
      }
      return;
    case "move":
      return handleMove(operands);
    case "sxi2q":
      return asm.puts(`movslq ${x86Operand(operands[0], "int")}, ${x86Operand(operands[1], "quad")}`);
    case "zxi2q":
      return asm.puts(`movl ${x86Operand(operands[0], "int")}, ${x86Operand(operands[1], "int")}`);
    case "sxb2i":
      return asm.puts(`movsbl ${x86Operand(operands[0], "byte")}, ${x86Operand(operands[1], "int")}`);
    case "sxh2i":
      return asm.puts(`movswl ${x86Operand(operands[0], "half")}, ${x86Operand(operands[1], "int")}`);
    case "sxb2q":
    case "sxb2p":
      return asm.puts(`movsbq ${x86Operand(operands[0], "byte")}, ${x86Operand(operands[1], "quad")}`);
    case "sxh2q":
      return asm.puts(`movswq ${x86Operand(operands[0], "half")}, ${x86Operand(operands[1], "quad")}`);
    case "nop":
      return asm.puts("nop");
    case "bieq":
      return handleX86IntBranch(operands, "je", "int");
    case "bpeq":
      return handleX86IntBranch(operands, "je", "ptr");
    case "bqeq":
      return handleX86IntBranch(operands, "je", "quad");
    case "bineq":
      return handleX86IntBranch(operands, "jne", "int");
    case "bpneq":
      return handleX86IntBranch(operands, "jne", "ptr");
    case "bqneq":
      return handleX86IntBranch(operands, "jne", "quad");
    case "bia":
      return handleX86IntBranch(operands, "ja", "int");
    case "bpa":
      return handleX86IntBranch(operands, "ja", "ptr");
    case "bqa":
      return handleX86IntBranch(operands, "ja", "quad");
    case "biaeq":
      return handleX86IntBranch(operands, "jae", "int");
    case "bpaeq":
      return handleX86IntBranch(operands, "jae", "ptr");
    case "bqaeq":
      return handleX86IntBranch(operands, "jae", "quad");
    case "bib":
      return handleX86IntBranch(operands, "jb", "int");
    case "bpb":
      return handleX86IntBranch(operands, "jb", "ptr");
    case "bqb":
      return handleX86IntBranch(operands, "jb", "quad");
    case "bibeq":
      return handleX86IntBranch(operands, "jbe", "int");
    case "bpbeq":
      return handleX86IntBranch(operands, "jbe", "ptr");
    case "bqbeq":
      return handleX86IntBranch(operands, "jbe", "quad");
    case "bigt":
      return handleX86IntBranch(operands, "jg", "int");
    case "bpgt":
      return handleX86IntBranch(operands, "jg", "ptr");
    case "bqgt":
      return handleX86IntBranch(operands, "jg", "quad");
    case "bigteq":
      return handleX86IntBranch(operands, "jge", "int");
    case "bpgteq":
      return handleX86IntBranch(operands, "jge", "ptr");
    case "bqgteq":
      return handleX86IntBranch(operands, "jge", "quad");
    case "bilt":
      return handleX86IntBranch(operands, "jl", "int");
    case "bplt":
      return handleX86IntBranch(operands, "jl", "ptr");
    case "bqlt":
      return handleX86IntBranch(operands, "jl", "quad");
    case "bilteq":
      return handleX86IntBranch(operands, "jle", "int");
    case "bplteq":
      return handleX86IntBranch(operands, "jle", "ptr");
    case "bqlteq":
      return handleX86IntBranch(operands, "jle", "quad");
    case "bbeq":
      return handleX86IntBranch(operands, "je", "byte");
    case "bbneq":
      return handleX86IntBranch(operands, "jne", "byte");
    case "bba":
      return handleX86IntBranch(operands, "ja", "byte");
    case "bbaeq":
      return handleX86IntBranch(operands, "jae", "byte");
    case "bbb":
      return handleX86IntBranch(operands, "jb", "byte");
    case "bbbeq":
      return handleX86IntBranch(operands, "jbe", "byte");
    case "bbgt":
      return handleX86IntBranch(operands, "jg", "byte");
    case "bbgteq":
      return handleX86IntBranch(operands, "jge", "byte");
    case "bblt":
      return handleX86IntBranch(operands, "jl", "byte");
    case "bblteq":
      return handleX86IntBranch(operands, "jle", "byte");
    case "btis":
      return handleX86BranchTest(operands, "js", "int");
    case "btps":
      return handleX86BranchTest(operands, "js", "ptr");
    case "btqs":
      return handleX86BranchTest(operands, "js", "quad");
    case "btiz":
      return handleX86BranchTest(operands, "jz", "int");
    case "btpz":
      return handleX86BranchTest(operands, "jz", "ptr");
    case "btqz":
      return handleX86BranchTest(operands, "jz", "quad");
    case "btinz":
      return handleX86BranchTest(operands, "jnz", "int");
    case "btpnz":
      return handleX86BranchTest(operands, "jnz", "ptr");
    case "btqnz":
      return handleX86BranchTest(operands, "jnz", "quad");
    case "btbs":
      return handleX86BranchTest(operands, "js", "byte");
    case "btbz":
      return handleX86BranchTest(operands, "jz", "byte");
    case "btbnz":
      return handleX86BranchTest(operands, "jnz", "byte");
    case "jmp":
      return asm.puts(`jmp ${x86CallOperand(operands[0])}`);
    case "baddio":
      return handleX86OpBranch(operands, "addl", "jo", "int");
    case "baddpo":
      return handleX86OpBranch(operands, "addq", "jo", "ptr");
    case "baddqo":
      return handleX86OpBranch(operands, "addq", "jo", "quad");
    case "baddis":
      return handleX86OpBranch(operands, "addl", "js", "int");
    case "baddps":
      return handleX86OpBranch(operands, "addq", "js", "ptr");
    case "baddqs":
      return handleX86OpBranch(operands, "addq", "js", "quad");
    case "baddiz":
      return handleX86OpBranch(operands, "addl", "jz", "int");
    case "baddpz":
      return handleX86OpBranch(operands, "addq", "jz", "ptr");
    case "baddqz":
      return handleX86OpBranch(operands, "addq", "jz", "quad");
    case "baddinz":
      return handleX86OpBranch(operands, "addl", "jnz", "int");
    case "baddpnz":
      return handleX86OpBranch(operands, "addq", "jnz", "ptr");
    case "baddqnz":
      return handleX86OpBranch(operands, "addq", "jnz", "quad");
    case "bsubio":
      return handleX86SubBranch(operands, "jo", "int");
    case "bsubis":
      return handleX86SubBranch(operands, "js", "int");
    case "bsubiz":
      return handleX86SubBranch(operands, "jz", "int");
    case "bsubinz":
      return handleX86SubBranch(operands, "jnz", "int");
    case "bmulio":
      return handleX86OpBranch(operands, "imull", "jo", "int");
    case "bmulis":
      return handleX86OpBranch(operands, "imull", "js", "int");
    case "bmuliz":
      return handleX86OpBranch(operands, "imull", "jz", "int");
    case "bmulinz":
      return handleX86OpBranch(operands, "imull", "jnz", "int");
    case "borio":
      return handleX86OpBranch(operands, "orl", "jo", "int");
    case "boris":
      return handleX86OpBranch(operands, "orl", "js", "int");
    case "boriz":
      return handleX86OpBranch(operands, "orl", "jz", "int");
    case "borinz":
      return handleX86OpBranch(operands, "orl", "jnz", "int");
    case "break":
      return asm.puts("int $3");
    case "call":
      return asm.puts(`call ${x86CallOperand(operands[0])}`);
    case "ret":
      return asm.puts("ret");
    case "cieq":
      return handleX86IntCompareSet(operands, "sete", "int");
    case "cbeq":
      return handleX86IntCompareSet(operands, "sete", "byte");
    case "cpeq":
      return handleX86IntCompareSet(operands, "sete", "ptr");
    case "cqeq":
      return handleX86IntCompareSet(operands, "sete", "quad");
    case "cineq":
      return handleX86IntCompareSet(operands, "setne", "int");
    case "cbneq":
      return handleX86IntCompareSet(operands, "setne", "byte");
    case "cpneq":
      return handleX86IntCompareSet(operands, "setne", "ptr");
    case "cqneq":
      return handleX86IntCompareSet(operands, "setne", "quad");
    case "cia":
      return handleX86IntCompareSet(operands, "seta", "int");
    case "cba":
      return handleX86IntCompareSet(operands, "seta", "byte");
    case "cpa":
      return handleX86IntCompareSet(operands, "seta", "ptr");
    case "cqa":
      return handleX86IntCompareSet(operands, "seta", "quad");
    case "ciaeq":
      return handleX86IntCompareSet(operands, "setae", "int");
    case "cbaeq":
      return handleX86IntCompareSet(operands, "setae", "byte");
    case "cpaeq":
      return handleX86IntCompareSet(operands, "setae", "ptr");
    case "cqaeq":
      return handleX86IntCompareSet(operands, "setae", "quad");
    case "cib":
      return handleX86IntCompareSet(operands, "setb", "int");
    case "cbb":
      return handleX86IntCompareSet(operands, "setb", "byte");
    case "cpb":
      return handleX86IntCompareSet(operands, "setb", "ptr");
    case "cqb":
      return handleX86IntCompareSet(operands, "setb", "quad");
    case "cibeq":
      return handleX86IntCompareSet(operands, "setbe", "int");
    case "cbbeq":
      return handleX86IntCompareSet(operands, "setbe", "byte");
    case "cpbeq":
      return handleX86IntCompareSet(operands, "setbe", "ptr");
    case "cqbeq":
      return handleX86IntCompareSet(operands, "setbe", "quad");
    case "cigt":
      return handleX86IntCompareSet(operands, "setg", "int");
    case "cbgt":
      return handleX86IntCompareSet(operands, "setg", "byte");
    case "cpgt":
      return handleX86IntCompareSet(operands, "setg", "ptr");
    case "cqgt":
      return handleX86IntCompareSet(operands, "setg", "quad");
    case "cigteq":
      return handleX86IntCompareSet(operands, "setge", "int");
    case "cbgteq":
      return handleX86IntCompareSet(operands, "setge", "byte");
    case "cpgteq":
      return handleX86IntCompareSet(operands, "setge", "ptr");
    case "cqgteq":
      return handleX86IntCompareSet(operands, "setge", "quad");
    case "cilt":
      return handleX86IntCompareSet(operands, "setl", "int");
    case "cblt":
      return handleX86IntCompareSet(operands, "setl", "byte");
    case "cplt":
      return handleX86IntCompareSet(operands, "setl", "ptr");
    case "cqlt":
      return handleX86IntCompareSet(operands, "setl", "quad");
    case "cilteq":
      return handleX86IntCompareSet(operands, "setle", "int");
    case "cblteq":
      return handleX86IntCompareSet(operands, "setle", "byte");
    case "cplteq":
      return handleX86IntCompareSet(operands, "setle", "ptr");
    case "cqlteq":
      return handleX86IntCompareSet(operands, "setle", "quad");
    case "cfeq":
      return handleX86FPCompareSet(node, "float", "eq");
    case "cdeq":
      return handleX86FPCompareSet(node, "double", "eq");
    case "cfneq":
      return handleX86FPCompareSet(node, "float", "setne");
    case "cdneq":
      return handleX86FPCompareSet(node, "double", "setne");
    case "cfnequn":
      return handleX86FPCompareSet(node, "float", "nequn");
    case "cdnequn":
      return handleX86FPCompareSet(node, "double", "nequn");
    case "cfgt":
      return handleX86FPCompareSet(node, "float", "seta");
    case "cdgt":
      return handleX86FPCompareSet(node, "double", "seta");
    case "cfgteq":
      return handleX86FPCompareSet(node, "float", "setae");
    case "cdgteq":
      return handleX86FPCompareSet(node, "double", "setae");
    case "cflt":
      return handleX86FPCompareSet(node, "float", "seta", "reverse");
    case "cdlt":
      return handleX86FPCompareSet(node, "double", "seta", "reverse");
    case "cflteq":
      return handleX86FPCompareSet(node, "float", "setae", "reverse");
    case "cdlteq":
      return handleX86FPCompareSet(node, "double", "setae", "reverse");
    case "tis":
      return handleX86SetTest(operands, "sets", "int");
    case "tiz":
      return handleX86SetTest(operands, "setz", "int");
    case "tinz":
      return handleX86SetTest(operands, "setnz", "int");
    case "tps":
      return handleX86SetTest(operands, "sets", "ptr");
    case "tpz":
      return handleX86SetTest(operands, "setz", "ptr");
    case "tpnz":
      return handleX86SetTest(operands, "setnz", "ptr");
    case "tqs":
      return handleX86SetTest(operands, "sets", "quad");
    case "tqz":
      return handleX86SetTest(operands, "setz", "quad");
    case "tqnz":
      return handleX86SetTest(operands, "setnz", "quad");
    case "tbs":
      return handleX86SetTest(operands, "sets", "byte");
    case "tbz":
      return handleX86SetTest(operands, "setz", "byte");
    case "tbnz":
      return handleX86SetTest(operands, "setnz", "byte");
    case "peek":
      return handleX86Peek(operands);
    case "poke":
      return handleX86Poke(operands);
    case "cdqi":
      return asm.puts("cdq");
    case "cqoq":
      return asm.puts("cqo");
    case "idivi":
      return asm.puts(`idivl ${x86Operand(operands[0], "int")}`);
    case "udivi":
      return asm.puts(`divl ${x86Operand(operands[0], "int")}`);
    case "idivq":
      return asm.puts(`idivq ${x86Operand(operands[0], "quad")}`);
    case "udivq":
      return asm.puts(`divq ${x86Operand(operands[0], "quad")}`);
    case "adcq":
      return asm.puts(`adcq ${x86Operands(operands, "quad", "quad")}`);
    case "sbcq":
      return asm.puts(`sbbq ${x86Operands(operands, "quad", "quad")}`);
    case "umulhq":
      return asm.puts(`mulq ${x86Operand(operands[0], "quad")}`);
    case "smulhq":
      return asm.puts(`imulq ${x86Operand(operands[0], "quad")}`);
    case "popcnti":
      return asm.puts(`popcntl ${x86Operands(operands, "int", "int")}`);
    case "popcntq":
      return asm.puts(`popcntq ${x86Operands(operands, "quad", "quad")}`);
    case "tzcnti":
      return countTrailingZeros(node, "int");
    case "tzcntq":
      return countTrailingZeros(node, "quad");
    case "lzcnti":
      return countLeadingZeros(node, "int");
    case "lzcntq":
      return countLeadingZeros(node, "quad");
    case "fq2d":
      return asm.puts(`movq ${x86Operand(operands[0], "quad")}, ${x86Operand(operands[1], "double")}`);
    case "fd2q":
      return asm.puts(`movq ${x86Operand(operands[0], "double")}, ${x86Operand(operands[1], "quad")}`);
    case "fi2f":
      return asm.puts(`movd ${x86Operands(operands, "int", "float")}`);
    case "ff2i":
      return asm.puts(`movd ${x86Operands(operands, "float", "int")}`);
    case "bo":
      return asm.puts(`jo ${asmLabel(operands[0])}`);
    case "bs":
      return asm.puts(`js ${asmLabel(operands[0])}`);
    case "bz":
      return asm.puts(`jz ${asmLabel(operands[0])}`);
    case "bnz":
      return asm.puts(`jnz ${asmLabel(operands[0])}`);
    case "bc":
      return asm.puts(`jc ${asmLabel(operands[0])}`);
    case "leai":
      return asm.puts(`leal ${x86AddressOperand(operands[0], "int")}, ${x86Operand(operands[1], "int")}`);
    case "memfence":
    case "fence":
      return asm.puts("lock; orl $0, (%rsp)");
    case "absf":
      asm.puts(`movl $0x80000000, ${x86Operand(X64_SCRATCH_REGISTER, "int")}`);
      asm.puts(`movd ${x86Operand(X64_SCRATCH_REGISTER, "int")}, ${x86Operand(operands[1], "float")}`);
      asm.puts(`andnps ${x86Operand(operands[0], "float")}, ${x86Operand(operands[1], "float")}`);
      return;
    case "absd":
      asm.puts(`movq $0x8000000000000000, ${x86Operand(X64_SCRATCH_REGISTER, "quad")}`);
      asm.puts(`movd ${x86Operand(X64_SCRATCH_REGISTER, "quad")}, ${x86Operand(operands[1], "double")}`);
      asm.puts(`andnps ${x86Operand(operands[0], "double")}, ${x86Operand(operands[1], "double")}`);
      return;
    case "negf":
      asm.puts(`movl $0x80000000, ${x86Operand(X64_SCRATCH_REGISTER, "int")}`);
      asm.puts(`movd ${x86Operand(X64_SCRATCH_REGISTER, "int")}, ${x86Operand(operands[1], "float")}`);
      asm.puts(`xorps ${x86Operand(operands[0], "float")}, ${x86Operand(operands[1], "float")}`);
      return;
    case "negd":
      asm.puts(`movq $0x8000000000000000, ${x86Operand(X64_SCRATCH_REGISTER, "quad")}`);
      asm.puts(`movd ${x86Operand(X64_SCRATCH_REGISTER, "quad")}, ${x86Operand(operands[1], "double")}`);
      asm.puts(`xorpd ${x86Operand(operands[0], "double")}, ${x86Operand(operands[1], "double")}`);
      return;
    case "tls_loadp":
      return asm.puts(`movq %gs:${immediateValue(operands[0]) * 8n}, ${x86Operand(operands[1], "quad")}`);
    case "tls_storep":
      return asm.puts(`movq ${x86Operand(operands[0], "ptr")}, %gs:${immediateValue(operands[1]) * 8n}`);
    case "atomicxchgaddb":
      return asm.puts(`lock xaddb ${x86Operands(operands, "byte", "byte")}`);
    case "atomicxchgaddh":
      return asm.puts(`lock xaddw ${x86Operands(operands, "half", "half")}`);
    case "atomicxchgaddi":
      return asm.puts(`lock xaddl ${x86Operands(operands, "int", "int")}`);
    case "atomicxchgaddq":
      return asm.puts(`lock xaddq ${x86Operands(operands, "quad", "quad")}`);
    case "atomicxchgsubb":
      asm.puts(`negb ${x86Operand(operands[0], "byte")}`);
      asm.puts(`lock xaddb ${x86Operands(operands, "byte", "byte")}`);
      return;
    case "atomicxchgsubh":
      asm.puts(`negw ${x86Operand(operands[0], "half")}`);
      asm.puts(`lock xaddw ${x86Operands(operands, "half", "half")}`);
      return;
    case "atomicxchgsubi":
      asm.puts(`negl ${x86Operand(operands[0], "int")}`);
      asm.puts(`lock xaddl ${x86Operands(operands, "int", "int")}`);
      return;
    case "atomicxchgsubq":
      asm.puts(`negq ${x86Operand(operands[0], "quad")}`);
      asm.puts(`lock xaddq ${x86Operands(operands, "quad", "quad")}`);
      return;
    case "atomicxchgb":
      return asm.puts(`xchgb ${x86Operands(operands, "byte", "byte")}`);
    case "atomicxchgh":
      return asm.puts(`xchgw ${x86Operands(operands, "half", "half")}`);
    case "atomicxchgi":
      return asm.puts(`xchgl ${x86Operands(operands, "int", "int")}`);
    case "atomicxchgq":
      return asm.puts(`xchgq ${x86Operands(operands, "quad", "quad")}`);
    case "batomicweakcasb":
      expectT0(operands[0]);
      asm.puts(`lock cmpxchgb ${x86Operand(operands[1], "byte")}, ${x86Operand(operands[2], "byte")}`);
      asm.puts(`jne ${asmLabel(operands[operands.length - 1])}`);
      return;
    case "batomicweakcash":
      expectT0(operands[0]);
      asm.puts(`lock cmpxchgw ${x86Operand(operands[1], "half")}, ${x86Operand(operands[2], "half")}`);
      asm.puts(`jne ${asmLabel(operands[operands.length - 1])}`);
      return;
    case "batomicweakcasi":
      expectT0(operands[0]);
      asm.puts(`lock cmpxchgl ${x86Operand(operands[1], "int")}, ${x86Operand(operands[2], "int")}`);
      asm.puts(`jne ${asmLabel(operands[operands.length - 1])}`);
      return;
    case "batomicweakcasq":
      expectT0(operands[0]);
      asm.puts(`lock cmpxchgq ${x86Operand(operands[1], "quad")}, ${x86Operand(operands[2], "quad")}`);
      asm.puts(`jne ${asmLabel(operands[operands.length - 1])}`);
      return;
    case "atomicweakcasb":
      expectT0(operands[0]);
      asm.puts(`lock cmpxchgb ${x86Operand(operands[1], "byte")}, ${x86Operand(operands[2], "byte")}`);
      return;
    case "atomicweakcash":
      expectT0(operands[0]);
      asm.puts(`lock cmpxchgw ${x86Operand(operands[1], "half")}, ${x86Operand(operands[2], "half")}`);
      return;
    case "atomicweakcasi":
      expectT0(operands[0]);
      asm.puts(`lock cmpxchgl ${x86Operand(operands[1], "int")}, ${x86Operand(operands[2], "int")}`);
      return;
    case "atomicweakcasq":
      expectT0(operands[0]);
      asm.puts(`lock cmpxchgq ${x86Operand(operands[1], "quad")}, ${x86Operand(operands[2], "quad")}`);
      return;
    default:
      return lowerDefault(node);
  }
}

export const backend: Backend = { getModifiedList: getModifiedListX86_64, lowerInstruction: lowerX86_64 };
