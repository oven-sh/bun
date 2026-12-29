// Copyright (C) 2011-2024 Apple Inc. All rights reserved.
// Copyright (C) 2014 University of Szeged. All rights reserved.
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
  FPRegisterID,
  Immediate,
  immediateValue,
  Instruction,
  Label,
  LabelReference,
  LocalLabel,
  LocalLabelReference,
  Register,
  RegisterID,
  Sequence,
  SpecialRegister,
  valueString,
  VecRegisterID,
  type CodeOrigin,
  type Node,
} from "./ast.ts";
import { lower, lowerDefault, type Backend } from "./backends.ts";
import { target } from "./config.ts";
import { hasFallThrough, isBranch, isPowerOfTwo } from "./instructions.ts";
import { memoize, runPasses, Tmp, type Lowering, type Pass } from "./opt.ts";
import {
  checkOperandCount,
  hasValue,
  log2,
  riscDropTags,
  riscLowerHardBranchOps,
  riscLowerHardBranchOps64,
  riscLowerMalformedAddresses,
  riscLowerMalformedImmediates,
  riscLowerMisplacedAddresses,
  riscLowerMisplacedImmediates,
  riscLowerNot,
  riscLowerShiftOps,
  riscLowerSimpleBranchOps,
  riscLowerTest,
  type AddressFilter,
} from "./risc.ts";

// Naming conventions:
//
// x<number>  => GPR. This is both the generic name of the register, and the name used
//               to indicate that the register is used in 64-bit mode.
// w<number>  => GPR in 32-bit mode. This is the low 32-bits of the GPR. If it is
//               mutated then the high 32-bit part of the register is zero filled.
// q<number>  => FPR. This is the generic name of the register.
// d<number>  => FPR used as an IEEE 64-bit binary floating point number (i.e. double).
//
// GPR conventions, to match the baseline JIT:
//
//  x0  => t0, a0, wa0, r0
//  x1  => t1, a1, wa1, r1
//  x2  => t2, a2, wa2
//  x3  => t3, a3, wa3
//  x4  => t4, a4, wa4
//  x5  => t5, a5, wa5
//  x6  => t6, a6, wa6
//  x7  => t7, a7, wa7
//  x8  => t8
//  x9  => t9, ws0
// x10  => t10, ws1
// x11  => t11, ws2
// x12  => t12, ws3
// x13  =>                  (scratch)
// x16  =>                  (scratch)
// x17  =>                  (scratch)
// x25  =>             csr6 (metadataTable)
// x26  =>             csr7 (PB)
// x27  =>             csr8 (numberTag)
// x28  =>             csr9
// x29  => cfr
//  sp  => sp
//  lr  => lr
//
// FPR conventions, to match the baseline JIT:
//
//  q0  => ft0, fa0, wfa0, fr
//  q1  => ft1, fa1, wfa1
//  q2  => ft2, fa2, wfa2
//  q3  => ft3, fa3, wfa3
//  q4  => ft4,      wfa4          (unused in baseline)
//  q5  => ft5,      wfa5          (unused in baseline)
//  q6  =>           wfa6          (unused in baseline)
//  q7  =>           wfa7          (unused in baseline)
//  q8  => csfr0                   (Only the lower 64 bits)
//  q9  => csfr1                   (Only the lower 64 bits)
// q10  => csfr2                   (Only the lower 64 bits)
// q11  => csfr3                   (Only the lower 64 bits)
// q12  => csfr4                   (Only the lower 64 bits)
// q13  => csfr5                   (Only the lower 64 bits)
// q14  => csfr6                   (Only the lower 64 bits)
// q15  => csfr7                   (Only the lower 64 bits)
//
// Vector registers:
// q16  => v0, v0_b, v0_h, v0_i, v0_q
// q17  => v1, v1_b, v1_h, v1_i, v1_q
// q18  => v2, v2_b, v2_h, v2_i, v2_q
// q19  => v3, v3_b, v3_h, v3_i, v3_q
// q20  => v4, v4_b, v4_h, v4_i, v4_q
// q21  => v5, v5_b, v5_h, v5_i, v5_q
// q22  => v6, v6_b, v6_h, v6_i, v6_q
// q23  => v7, v7_b, v7_h, v7_i, v7_q
// Shared for FPR/Vector
// q31  => scratch

type Kind = "word" | "ptr" | "quad" | "float" | "double" | "vector" | "vector_with_interpretation";
type Operands = readonly Node[];

function arm64BitSizeForKind(kind: Kind): number {
  switch (kind) {
    case "word":
      return 32;
    case "ptr":
      return target.settings.ADDRESS64 ? 64 : 32;
    case "quad":
      return 64;
    default:
      throw new Error(`Bad GPR kind ${kind}`);
  }
}

function arm64GPRName(name: string, kind: Kind): string {
  return arm64BitSizeForKind(kind) === 64 ? name : "w" + name.slice(1);
}

function arm64FPRName(name: string, kind: Kind): string {
  if (kind === "double") return "d" + name.slice(1);
  if (kind === "float") return "s" + name.slice(1);
  return arm64VecName(name, kind);
}

function arm64VecName(name: string, kind: Kind): string {
  if (kind === "vector") return "v" + name.slice(1);
  if (kind === "vector_with_interpretation") return "q" + name.slice(1);
  throw new Error(`Bad FPR kind ${kind}`);
}

const ARM64_EXTRA_GPRS = [new SpecialRegister("x16"), new SpecialRegister("x17"), new SpecialRegister("x13")];
const ARM64_EXTRA_FPRS = [new SpecialRegister("q31")];

const ARM64_REGISTERS = new Map([
  ["cfr", "x29"],
  ["zr", "xzr"],
]);
for (let i = 0; i <= 12; ++i) ARM64_REGISTERS.set(`t${i}`, `x${i}`);
for (let i = 0; i <= 9; ++i) ARM64_REGISTERS.set(`csr${i}`, `x${19 + i}`);
for (let i = 0; i <= 7; ++i) {
  ARM64_REGISTERS.set(`ft${i}`, `q${i}`);
  ARM64_REGISTERS.set(`csfr${i}`, `q${8 + i}`);
  ARM64_REGISTERS.set(`v${i}`, `v${16 + i}`);
  ARM64_REGISTERS.set(`v${i}_b`, `v${16 + i}.b`);
  ARM64_REGISTERS.set(`v${i}_h`, `v${16 + i}.h`);
  ARM64_REGISTERS.set(`v${i}_i`, `v${16 + i}.s`);
  ARM64_REGISTERS.set(`v${i}_q`, `v${16 + i}.d`);
}
for (const { name } of [...ARM64_EXTRA_GPRS, ...ARM64_EXTRA_FPRS]) ARM64_REGISTERS.set(name, name);

function arm64RegisterOperand(register: Register, kind: Kind): string {
  const name = ARM64_REGISTERS.get(register.name);
  if (name === undefined) {
    if (register.name === "sp") return "sp";
    if (register.name === "lr") return "x30";
    throw new Error(`Bad register name ${register.name}`);
  }
  return name[0] === "x" ? arm64GPRName(name, kind) : name[0] === "q" ? arm64FPRName(name, kind) : arm64VecName(name, kind);
}

// Only for comparing with a small range, and for what is within one: a number does not hold every offset.
function offsetOf(address: Address | BaseIndex): number {
  return Number(immediateValue(address.offset));
}

function checkedOffset(address: Address | BaseIndex, min: number, max: number): number {
  const offset = offsetOf(address);
  if (offset < min || offset > max) throw new Error(`Invalid offset ${address.offset.dump()} at ${address.codeOrigin}`);
  return offset;
}

function asAddress(operand: Node): Address {
  if (operand instanceof Address) return operand;
  throw new Error(`Expected an address with an immediate offset but got '${operand.dump()}'`);
}

export function checkRegister(operand: Node): void {
  if (!operand.isRegister()) throw new Error(`Expected a register but got '${operand.dump()}'`);
}

export function asRegisterID(operand: Node): RegisterID {
  if (operand instanceof RegisterID) return operand;
  throw new Error(`Expected a general purpose register but got '${operand.dump()}'`);
}

function asmLabel(operand: Node): string {
  return asLabelReference(operand).asmLabel();
}

function arm64MaxOffset(kind: Kind): number {
  switch (kind) {
    case "vector":
    case "vector_with_interpretation":
      return 65520;
    case "quad":
    case "double":
      return 32760;
    case "ptr":
      return target.settings.ADDRESS64 ? 32760 : 16380;
    case "word":
    case "float":
      return 16380;
  }
}

function arm64BaseAndIndex(address: BaseIndex, kind: Kind): string {
  const registers = `${arm64Operand(address.base, kind)}, ${arm64Operand(address.index, kind)}`;
  const shift = address.scaleShift();
  return shift === 0 ? registers : `${registers}, lsl #${shift}`;
}

function arm64Operand(operand: Node, kind: Kind): string {
  if (operand instanceof Register) return arm64RegisterOperand(operand, kind);
  if (operand instanceof Immediate) return `#${operand.value}`;
  if (operand instanceof Address) {
    const offset = checkedOffset(operand, -256, arm64MaxOffset(kind));
    const base = arm64Operand(operand.base, "quad");
    return offset === 0 ? `[${base}]` : `[${base}, #${offset}]`;
  }
  if (operand instanceof BaseIndex) {
    checkedOffset(operand, 0, 0);
    return `[${arm64BaseAndIndex(operand, "quad")}]`;
  }
  throw new Error(operand === undefined ? "Too few operands" : `Bad operand '${operand.dump()}'`);
}

function arm64SimpleAddressOperand(operand: Node): string {
  const address = asAddress(operand);
  checkedOffset(address, 0, 0);
  return `[${arm64Operand(address.base, "quad")}]`;
}

function arm64PairAddressOperand(operand: Node): string {
  const address = asAddress(operand);
  return `[${arm64Operand(address.base, "quad")}, #${checkedOffset(address, -512, 504)}]`;
}

// FIXME: We could support AbsoluteAddress for lea, but we don't.
function arm64EmitLea(operand: Node, destination: Node, kind: Kind): void {
  if (operand instanceof BaseIndex) return asm.puts(`add ${arm64Operand(destination, kind)}, ${arm64BaseAndIndex(operand, kind)}`);
  const address = asAddress(operand);
  const offset = immediateValue(address.offset);
  const registers = `${arm64Operand(destination, kind)}, ${arm64Operand(address.base, kind)}`;
  asm.puts(offset === 0n ? `mov ${registers}` : `add ${registers}, #${offset}`);
}

//
// Actual lowering code follows.
//

// Pre- and post-indexed accesses fold the offset into the base register as a side effect of the
// access. The lowerings that legalise an out-of-range offset compute the address into a temporary
// instead, which would drop that writeback without a diagnostic, so these opcodes are kept out of
// those lowerings and their offset has to be encodable exactly as written. Post-indexed forms carry
// the increment as a separate operand, so their address has to be a bare base register.
const ARM64_INDEXED_LOAD_STORE_OFFSETS = new Map<string, [min: number, max: number]>([
  ["loadqinc", [0, 0]],
  ["loadbinc", [0, 0]],
  ["loadbpreinc", [-256, 255]],
]);

function isArm64IndexedLoadStore(opcode: string): boolean {
  return ARM64_INDEXED_LOAD_STORE_OFFSETS.has(opcode);
}

function arm64IndexedLoadStoreAddress(opcode: string, operand: Node): Address {
  const address = asAddress(operand);
  checkedOffset(address, ...ARM64_INDEXED_LOAD_STORE_OFFSETS.get(opcode)!);
  return address;
}

function arm64OffsetScale(opcode: string): number {
  if (/^(loadv|storev)$/.test(opcode)) return 16;
  if (/^(loadp|storep)$/.test(opcode)) return target.settings.ADDRESS64 ? 8 : 4;
  if (/^(loadq|storeq|loadd|stored)$/.test(opcode)) return 8;
  if (/^(loadi|loadis|storei|loadf|storef)$/.test(opcode)) return 4;
  if (/^(loadh|loadhsi|loadhsq|storeh)$/.test(opcode)) return 2;
  // That of a byte, which for anything else gives a conservative estimate of the max offset.
  return 1;
}

function isMalformedArm64LoadStoreAddress(opcode: string): (address: Address) => boolean {
  if (/^(load|store)pair/.test(opcode)) return address => isMalformedArm64LoadStorePairAddress(opcode, offsetOf(address));
  if (/^(atomic|loadlinkacq|storecondrel)/.test(opcode)) return address => offsetOf(address) !== 0;
  const scale = arm64OffsetScale(opcode);
  return address => {
    const offset = offsetOf(address);
    return !((offset >= -256 && offset <= 255) || (offset >= 0 && offset <= 4095 * scale && offset % scale === 0));
  };
}

function isMalformedArm64LoadStorePairAddress(opcode: string, offset: number): boolean {
  let alignment;
  if (opcode.endsWith("pairi")) alignment = 4;
  else if (opcode.endsWith("pairq") || opcode.endsWith("paird")) alignment = 8;
  else if (opcode.endsWith("pairv")) alignment = 16;
  else throw new Error(`Unknown pair instruction ${opcode}`);

  // ARM64 load/store pair offset range is 7-bit signed imm * alignment
  return offset < -64 * alignment || offset > 63 * alignment || offset % alignment !== 0;
}

function arm64LowerMalformedLoadStoreAddresses(opcode: string): Lowering | undefined {
  if (!/^(load|store)/.test(opcode) || isArm64IndexedLoadStore(opcode)) return;
  const operandCount = /^(load|store)pair/.test(opcode) ? 3 : 2;
  const addressIndex = opcode.startsWith("load") ? 0 : operandCount - 1;
  const isMalformed = isMalformedArm64LoadStoreAddress(opcode);
  return (node, newList) => {
    const { codeOrigin, operands } = node;
    const address = operands[addressIndex];
    if (!(address instanceof Address) || !isMalformed(address)) return;

    const tmp = new Tmp(codeOrigin, "gpr");
    const indexed = new BaseIndex(codeOrigin, address.base, tmp, new Immediate(codeOrigin, 1n), new Immediate(codeOrigin, 0n));
    newList.push(new Instruction(codeOrigin, "move", [address.offset, tmp]));
    newList.push(node.cloneWithNewOperands(operands.slice(0, operandCount).with(addressIndex, indexed)));
  };
}

function arm64LowerLabelReferences(opcode: string, sequenceOrigin: CodeOrigin): Lowering | undefined {
  if (!/^(load(i|is|p|q|b|bsi|bsq|h|hsi|hsq|d|f|v)|leap)$/.test(opcode)) return;
  return ({ codeOrigin, operands }, newList) => {
    const labelRef = operands[0];
    if (!(labelRef instanceof LabelReference)) return;

    const dest = operands[1];
    const isFPR = dest instanceof FPRegisterID || dest instanceof VecRegisterID || (dest instanceof Tmp && dest.kind === "fpr");
    const addrReg = isFPR ? new Tmp(codeOrigin, "gpr") : dest;
    newList.push(new Instruction(sequenceOrigin, "globaladdr", [new LabelReference(codeOrigin, labelRef.label), addrReg]));
    if (opcode !== "leap" || labelRef.offset !== 0n) {
      checkRegister(addrReg);
      const address = new Address(codeOrigin, addrReg, new Immediate(codeOrigin, labelRef.offset));
      newList.push(new Instruction(sequenceOrigin, opcode, [address, dest]));
    }
  };
}

function arm64LowerTransfers(opcode: string): Lowering | undefined {
  if (!/^transfer[iqp]$/.test(opcode)) return;
  return (node, newList) => {
    const { codeOrigin, operands, annotation } = node;
    const suffix = opcode.slice(-1);
    const tmp = new Tmp(codeOrigin, "gpr");
    newList.push(new Instruction(codeOrigin, "load" + suffix, [operands[0], tmp], annotation));
    newList.push(new Instruction(codeOrigin, "store" + suffix, [tmp, operands[1]], annotation));
  };
}

function arm64CheckNoFallThrough(list: readonly Node[], end: number, section: string, location: CodeOrigin | string): void {
  const last = list.slice(0, end).findLast(node => node instanceof Instruction || node instanceof Label || node instanceof LocalLabel);
  if (last === undefined) return;
  if (last instanceof Instruction && (last.opcode === "section" || last.opcode === "break" || !hasFallThrough(last.opcode))) return;
  throw new Error(`Control can fall through the end of section ${section} at ${location}: end the code before it with jmp, ret or break`);
}

function sectionName(node: Instruction): string {
  if (node.operands.length === 0) throw new Error(`A section needs a name at ${node.codeOrigin}`);
  return valueString(node.operands[0]);
}

// Also runs on the sequences that an instruction lowers itself to, in the middle of a section.
function arm64BranchToOtherSectionsThroughVeneers(list: readonly Node[]): Node[] {
  let section = asm.section;
  const sectionsAndBranches: number[] = [];
  list.forEach((node, index) => {
    if (!(node instanceof Instruction)) {
      if (node instanceof Label) node.section = section;
    } else if (isBranch(node.opcode)) {
      if (node.operands.at(-1) instanceof LabelReference) sectionsAndBranches.push(index);
    } else if (node.opcode === "section") {
      section = sectionName(node);
      sectionsAndBranches.push(index);
    }
  });

  const newList = list.slice();
  const veneers = new Map<Label, Label>();
  let veneerCount = 0;
  section = asm.section;
  function putVeneers(position: number): void {
    const nodes: Node[] = [];
    for (const [label, veneer] of veneers)
      nodes.push(veneer, new Instruction(veneer.codeOrigin, "jmp", [new LabelReference(veneer.codeOrigin, label)]));
    newList.splice(position, 0, ...nodes);
    veneers.clear();
  }
  for (const index of sectionsAndBranches) {
    const node = list[index] as Instruction;
    const position = index + newList.length - list.length;
    if (node.opcode === "section") {
      arm64CheckNoFallThrough(list, index, section, node.codeOrigin);
      putVeneers(position);
      section = sectionName(node);
      continue;
    }
    const { label } = node.operands.at(-1) as LabelReference;
    if (label.section === undefined || label.section === section) continue;
    let veneer = veneers.get(label);
    if (veneer === undefined) {
      veneer = Label.forName(node.codeOrigin, `${label.name}_veneer_${++veneerCount}`, true);
      veneer.section = section;
      veneers.set(label, veneer);
    }
    newList[position] = node.cloneWithNewOperands(node.operands.with(-1, new LabelReference(node.codeOrigin, veneer)));
  }
  if (veneers.size) {
    arm64CheckNoFallThrough(list, list.length, section, "the end of the code");
    putVeneers(newList.length);
  }
  return newList;
}

function usesSpecialRegister(operand: Node): boolean {
  if (operand instanceof Address) return usesSpecialRegister(operand.base);
  if (operand instanceof BaseIndex) return usesSpecialRegister(operand.base) || usesSpecialRegister(operand.index);
  return operand instanceof RegisterID && operand.name === "sp";
}

function arm64FixSpecialRegisterArithmeticMode(opcode: string): Lowering | undefined {
  if (target.settings.ADDRESS64 || !/^(addp|subp|mulp|divp|leap)$|^bp/.test(opcode)) return;
  return ({ codeOrigin, operands, annotation }, newList) => {
    if (operands.some(usesSpecialRegister)) newList.push(new Instruction(codeOrigin, opcode.replace("p", "q"), operands, annotation));
  };
}

function isOnlyJumpedTo(label: Label): boolean {
  return label.alignTo !== undefined || /^_llint_(aot_)?op_|_return_location(_wide16|_wide32)?$/.test(label.name);
}

// A label gets a BTI if C++ can name it or the code takes its address. Consecutive labels share one, because code relies on their addresses being equal.
// A jmp with a tag is a tail call.
export function arm64InsertBTI(list: readonly Node[]): Node[] {
  const addressTakenLabels = new Set<Label>();
  for (let index = 0; index < list.length; ++index) {
    const node = list[index];
    if (!(node instanceof Instruction) || isBranch(node.opcode) || node.opcode === "jmp" || node.opcode === "call") continue;
    for (let i = 0; i < node.operands.length; ++i) {
      const operand = node.operands[i];
      if (operand instanceof LocalLabelReference) throw new Error(`The address of a local label is taken at ${node.codeOrigin}`);
      if (operand instanceof LabelReference) addressTakenLabels.add(operand.label);
    }
  }

  const newList: Node[] = [];
  let pendingLabels: Label[] = [];
  for (let index = 0; index < list.length; ++index) {
    let node = list[index];
    if (node instanceof Instruction || node instanceof LocalLabel) {
      if (pendingLabels.length) {
        const isCode = node instanceof LocalLabel || node.opcode !== "section";
        const opcode = pendingLabels.every(isOnlyJumpedTo) ? "indirectJumpTarget" : "indirectCallOrJumpTarget";
        if (isCode) newList.push(new Instruction(node.codeOrigin, opcode, []));
        pendingLabels = [];
      }
      if (node instanceof Instruction && node.opcode === "jmp" && node.operands.length > 1 && !node.operands[0].isLabel()) {
        const callee = node.operands[0];
        newList.push(new Instruction(node.codeOrigin, callee.isAddress() ? "loadp" : "move", [callee, new SpecialRegister("x16")]));
        node = new Instruction(node.codeOrigin, "indirectTailCall", [], node.annotation);
      }
    } else if (node instanceof Label && (node.global || addressTakenLabels.has(node))) pendingLabels.push(node);
    newList.push(node);
  }
  return newList;
}

// With ADDRESS64: without it no access has a register offset, which is all that the size is needed for.
function heapAccessSize(opcode: string): number {
  if (/^(loadb|loadbsi|loadbsq|storeb|loadlinkacqb|storecondrelb|atomic[a-z]+b)$|^(bb|btb|cb|tb)/.test(opcode)) return 1;
  if (/^(loadh|loadhsi|loadhsq|orh|storeh|loadlinkacqh|storecondrelh|atomic[a-z]+h)$/.test(opcode)) return 2;
  if (/^(load|store|add|and|lshift|mul|neg|not|or|rshift|urshift|sub|xor|smull|lea)i$|^(bi|bti|ci|ti)/.test(opcode)) return 4;
  if (/^(loadis|addis|subis|mulis|loadf|storef|loadlinkacqi|storecondreli|atomic[a-z]+i)$/.test(opcode)) return 4;
  if (/^(load|store|lshift|neg|rshift|urshift|add|mul|and|or|sub|xor|lea)[pq]$|^(b|bt|c|t)[pq]/.test(opcode)) return 8;
  if (/^(load|store|add|div|sub|mul|sqrt)d$|^bd/.test(opcode)) return 8;
  if (/^(jmp|call|loadlinkacqq|storecondrelq|atomic[a-z]+q|loadv|storev)$/.test(opcode)) return 8;
  if (/^(load|store)pairi$/.test(opcode)) return 4;
  if (/^(load|store)pair[qpd]$/.test(opcode)) return 8;
  if (/^(load|store)pairv$/.test(opcode)) return 16;
  throw new Error(`Bad instruction ${opcode} for heap access`);
}

function validAddressesOf(opcode: string): AddressFilter {
  if (isArm64IndexedLoadStore(opcode)) return () => true;
  const size = heapAccessSize(opcode);
  const isMalformed = isMalformedArm64LoadStoreAddress(opcode);
  const isLea = opcode.startsWith("lea");
  const registerOffsetForm =
    target.settings.ADDRESS64 && !/^(loadpair|storepair|atomic|loadlinkacq|storecondrel|loadv$|storev$)/.test(opcode);
  return address => {
    if (address instanceof Address) return !isMalformed(address);
    if (!(address instanceof BaseIndex) || offsetOf(address) !== 0) return false;
    return isLea || (registerOffsetForm && (address.scaleValue() === 1 || address.scaleValue() === size));
  };
}

function validAddressesOfLoadOrStore(opcode: string): AddressFilter {
  if (isArm64IndexedLoadStore(opcode) || opcode.startsWith("lea")) return () => true;
  if (!/^(load|store|atomic)/.test(opcode)) throw new Error(`Bad instruction ${opcode} for heap access`);
  const isMalformed = isMalformedArm64LoadStoreAddress(opcode);
  return address => !(address instanceof Address) || !isMalformed(address);
}

// The rules for which immediates are valid for and/or/xor/tst instructions are fairly involved, see https://dinfuehr.github.io/blog/encoding-of-immediate-values-on-aarch64/
// The bits have to repeat an element that is one rotated run of ones. The value is those bits as an unsigned or as a signed number.
function isValidLogicalImmediate(value: bigint, width: number): boolean {
  if (value < -(1n << BigInt(width - 1)) || value >= 1n << BigInt(width)) return false;
  let element = BigInt.asUintN(width, value).toString(2).padStart(width, "0");
  while (element.length > 2 && element.startsWith(element.slice(element.length / 2))) element = element.slice(element.length / 2);
  return /^(0+1+0*|1+0+1*)$/.test(element);
}

function getModifiedListARM64({ list, codeOrigin }: Sequence): readonly Node[] {
  if (target.settings.BRANCH_TARGET_IDENTIFICATION) list = arm64InsertBTI(list);
  return getModifiedListARM64Common(list, codeOrigin, riscDropTags, riscLowerMisplacedAddresses);
}

export function getModifiedListARM64Common(
  list: readonly Node[],
  sequenceOrigin: CodeOrigin,
  lowerTags: Pass,
  lowerMisplacedAddresses: Pass,
): readonly Node[] {
  const passes: Pass[] = [
    lowerTags,
    riscLowerNot,
    riscLowerSimpleBranchOps,
    target.settings.ADDRESS64 ? riscLowerHardBranchOps64 : riscLowerHardBranchOps,
    riscLowerShiftOps,
    arm64LowerTransfers,
    arm64LowerMalformedLoadStoreAddresses,
    opcode => arm64LowerLabelReferences(opcode, sequenceOrigin),
    riscLowerMalformedAddresses(validAddressesOf),
    riscLowerMisplacedImmediates(["storeb", "storeh", "storei", "storep", "storeq"]),
    riscLowerMalformedImmediates(
      value => value >= 0n && value <= 4095n,
      value => isValidLogicalImmediate(value, 64),
      value => isValidLogicalImmediate(value, 32),
    ),
    lowerMisplacedAddresses,
    riscLowerMalformedAddresses(validAddressesOfLoadOrStore),
    riscLowerTest(
      ({ opcode, operands }) =>
        arm64TestBitBranchOperands(opcode, operands) !== undefined || arm64TestLogicalImmBranchOperands(opcode, operands) !== undefined,
    ),
    arm64FixSpecialRegisterArithmeticMode,
  ];
  return runPasses(arm64BranchToOtherSectionsThroughVeneers(list), passes, { gpr: ARM64_EXTRA_GPRS, fpr: ARM64_EXTRA_FPRS });
}

function arm64Operands(operands: Operands, kind: Kind, count = operands.length): string {
  let result = count > 0 ? arm64Operand(operands[0], kind) : "";
  for (let index = 1; index < count; ++index) result += ", " + arm64Operand(operands[index], kind);
  return result;
}

function arm64FlippedOperands(operands: Operands, kind: Kind): string {
  const last = operands.length - 1;
  let result = arm64Operand(operands[last], kind);
  for (let index = 0; index < last; ++index) result += ", " + arm64Operand(operands[index], kind);
  return result;
}

// TAC = three address code.
function arm64TACOperands(operands: Operands, kind: Kind): string {
  if (operands.length === 3) return arm64FlippedOperands(operands, kind);
  checkOperandCount(operands, 2);
  return arm64Operand(operands[1], kind) + ", " + arm64FlippedOperands(operands, kind);
}

function emitARM64AddShift(opcode: string, operands: Operands, kind: Kind): void {
  checkOperandCount(operands, 4);
  const registers = [operands[3], operands[0], operands[1]];
  registers.forEach(checkRegister);
  if (!operands[2].isImmediate()) throw new Error(`Expected an immediate but got '${operands[2].dump()}'`);
  asm.puts(`${opcode} ${arm64Operands(registers, kind)}, lsl #${valueString(operands[2])}`);
}

function emitARM64Add(opcode: string, operands: Operands, kind: Kind): void {
  const addsNothing = hasValue(operands[0], 0n) && !opcode.endsWith("s");
  if (operands.length === 3) {
    checkRegister(operands[1]);
    checkRegister(operands[2]);
    if (addsNothing) {
      if (operands[1] !== operands[2]) emitARM64("mov", operands.slice(1), kind);
    } else if (operands[0].isImmediate()) {
      emitARM64Unflipped(opcode, operands.toReversed(), kind);
    } else {
      checkRegister(operands[0]);
      emitARM64(opcode, operands, kind);
    }
    return;
  }

  checkOperandCount(operands, 2);
  if (!addsNothing) emitARM64TAC(opcode, operands, kind);
}

// riscLowerMalformedImmediates has already made a shift of a multiplication by a power of two.
function emitARM64Mul(operands: Operands, kind: Kind): void {
  asm.puts(`madd ${arm64TACOperands(operands, kind)}, ${arm64GPRName("xzr", kind)}`);
}

function emitARM64Sub(opcode: string, operands: Operands, kind: Kind): void {
  if (operands.length === 3) {
    checkRegister(operands[0]);
    checkRegister(operands[2]);
    if (hasValue(operands[1], 0n) && !opcode.endsWith("s")) {
      if (operands[0] !== operands[2]) emitARM64("mov", [operands[0], operands[2]], kind);
      return;
    }
  }

  if (operands.length === 2 && hasValue(operands[0], 0n) && !opcode.endsWith("s")) return;

  emitARM64TAC(opcode, operands, kind);
}

export function emitARM64Unflipped(opcode: string, operands: Operands, kind: Kind): void {
  asm.puts(`${opcode} ${arm64Operands(operands, kind)}`);
}

function emitARM64TAC(opcode: string, operands: Operands, kind: Kind): void {
  asm.puts(`${opcode} ${arm64TACOperands(operands, kind)}`);
}

function arm64LogicalImmediate(value: bigint, kind: Kind): string {
  return `#0x${BigInt.asUintN(arm64BitSizeForKind(kind), value).toString(16)}`;
}

function emitARM64LogicalTAC(opcode: string, operands: Operands, kind: Kind): void {
  if (operands.length === 3 && operands[0].isImmediate()) operands = [operands[1], operands[0], operands[2]];
  if (operands.length === 3 && operands[1].isImmediate()) {
    const registers = `${arm64Operand(operands[2], kind)}, ${arm64Operand(operands[0], kind)}`;
    return asm.puts(`${opcode} ${registers}, ${arm64LogicalImmediate(immediateValue(operands[1]), kind)}`);
  }
  if (operands.length === 2 && operands[0].isImmediate()) {
    const register = arm64Operand(operands[1], kind);
    return asm.puts(`${opcode} ${register}, ${register}, ${arm64LogicalImmediate(immediateValue(operands[0]), kind)}`);
  }
  emitARM64TAC(opcode, operands, kind);
}

function emitARM64Div(opcode: string, operands: Operands, kind: Kind): void {
  if (operands.length !== 2) checkOperandCount(operands, 3);
  emitARM64Unflipped(opcode, [operands[operands.length - 1], operands[1], operands[0]], kind);
}

function emitARM64TACWithOperandSuffix(opcode: string, operands: Operands, kind: "float" | "double"): void {
  const size = kind === "float" ? 8 : 16;
  const names = operands.map(operand => {
    if (!(operand instanceof FPRegisterID)) throw new Error(`Expected a floating point register but got '${operand.dump()}'`);
    return `${arm64Operand(operand, "vector")}.${size}b`;
  });
  if (operands.length === 2) return asm.puts(`${opcode} ${names[1]}, ${names[1]}, ${names[0]}`);
  checkOperandCount(operands, 3);
  asm.puts(`${opcode} ${names[2]}, ${names[0]}, ${names[1]}`);
}

export function emitARM64(opcode: string, operands: Operands, kind: Kind | [source: Kind, destination: Kind]): void {
  if (typeof kind === "string") return asm.puts(`${opcode} ${arm64FlippedOperands(operands, kind)}`);
  checkOperandCount(operands, 2);
  asm.puts(`${opcode} ${arm64Operand(operands[1], kind[1])}, ${arm64Operand(operands[0], kind[0])}`);
}

function emitARM64Access(opcode: string, opcodeNegativeOffset: string, register: Node, memory: Node, kind: Kind): void {
  if (memory instanceof Address && offsetOf(memory) < 0) opcode = opcodeNegativeOffset;
  asm.puts(`${opcode} ${arm64Operand(register, kind)}, ${arm64Operand(memory, kind)}`);
}

function emitARM64Atomic(opcode: string, first: Node, second: Node, memory: Node, kind: Kind): void {
  asm.puts(`${opcode} ${arm64Operand(first, kind)}, ${arm64Operand(second, kind)}, ${arm64SimpleAddressOperand(memory)}`);
}

function emitARM64Pair(opcode: string, first: Node, second: Node, memory: Node, kind: Kind): void {
  asm.puts(`${opcode} ${arm64Operand(first, kind)}, ${arm64Operand(second, kind)}, ${arm64PairAddressOperand(memory)}`);
}

function emitARM64Shift(opcodeRegs: "lslv" | "asrv" | "lsrv", opcodeImmediate: string, operands: Operands, kind: Kind): void {
  const amount = operands[operands.length - 2];
  if (!amount.isImmediate()) return emitARM64TAC(opcodeRegs, operands, kind);

  const bitSize = arm64BitSizeForKind(kind);
  const maskedAmount = Number(immediateValue(amount)) & (bitSize - 1);
  const isInPlace = operands.length === 2;
  if (maskedAmount === 0 && isInPlace && bitSize === 64) return;

  const registers = `${arm64Operand(operands[isInPlace ? 1 : 2], kind)}, ${arm64Operand(operands[isInPlace ? 1 : 0], kind)}`;
  if (maskedAmount === 0) asm.puts(`mov ${registers}`);
  else if (opcodeRegs === "lslv") asm.puts(`${opcodeImmediate} ${registers}, #${bitSize - maskedAmount}, #${bitSize - 1 - maskedAmount}`);
  else asm.puts(`${opcodeImmediate} ${registers}, #${maskedAmount}, #${bitSize - 1}`);
}

function emitARM64Branch(opcode: string, operands: Operands, kind: Kind, branchOpcode: string): void {
  const last = operands.length - 1;
  asm.puts(`${opcode} ${arm64Operands(operands, kind, last)}`);
  asm.puts(`${branchOpcode} ${asmLabel(operands[last])}`);
}

function emitARM64EqualityBranch(opcodeZero: string, operands: Operands, kind: Kind, branchOpcode: string): void {
  if (operands.length < 2) throw new Error("Too few operands");
  if (hasValue(operands[0], 0n)) asm.puts(`${opcodeZero} ${arm64Operand(operands[1], kind)}, ${asmLabel(operands[2])}`);
  else if (hasValue(operands[1], 0n)) asm.puts(`${opcodeZero} ${arm64Operand(operands[0], kind)}, ${asmLabel(operands[2])}`);
  else emitARM64Branch(`subs ${arm64GPRName("xzr", kind)}, `, operands, kind, branchOpcode);
}

function arm64TestBitBranchOperands(opcode: string, operands: Operands): { register: Node; bit: number } | undefined {
  if (operands.length !== 3 || !(operands[2] instanceof LocalLabelReference) || !/^bt[ibpq]n?z$/.test(opcode)) return undefined;
  const maskIndex = operands[0].isImmediate() ? 0 : 1;
  const mask = operands[maskIndex];
  const register = operands[1 - maskIndex];
  if (!(mask instanceof Immediate) || !register.isRegister() || !isPowerOfTwo(mask.value)) return undefined;
  return { register, bit: log2(mask.value) };
}

function arm64TestLogicalImmBranchOperands(opcode: string, operands: Operands): { register: Node; mask: bigint } | undefined {
  if (operands.length !== 3 || !(operands[2] instanceof LocalLabelReference) || !/^bt[ibpq]n?z$/.test(opcode)) return undefined;
  const maskIndex = operands[0].isImmediate() ? 0 : 1;
  const mask = operands[maskIndex];
  const register = operands[1 - maskIndex];
  const width = opcode[2] === "q" || (opcode[2] === "p" && target.settings.ADDRESS64) ? 64 : 32;
  if (!(mask instanceof Immediate) || !register.isRegister() || !isValidLogicalImmediate(mask.value, width)) return undefined;
  return { register, mask: mask.value };
}

// riscLowerTest has lowered the tests that are neither of one bit nor of a logical immediate.
function emitARM64TestBitBranch(opcode: string, operands: Operands, kind: Kind): void {
  const bitBranch = arm64TestBitBranchOperands(opcode, operands);
  if (bitBranch) {
    const { register, bit } = bitBranch;
    const width = arm64BitSizeForKind(kind);
    if (bit >= width) throw new Error(`Bit ${bit} does not fit in ${width} bits`);
    const tested = arm64Operand(register, bit < 32 ? "word" : "quad");
    return asm.puts(`${opcode.endsWith("nz") ? "tbnz" : "tbz"} ${tested}, #${bit}, ${asmLabel(operands[2])}`);
  }
  const { register, mask } = arm64TestLogicalImmBranchOperands(opcode, operands)!;
  asm.puts(`tst ${arm64Operand(register, kind)}, ${arm64LogicalImmediate(mask, kind)}`);
  asm.puts(`${opcode.endsWith("nz") ? "b.ne" : "b.eq"} ${asmLabel(operands[2])}`);
}

function emitARM64CompareFP(operands: Operands, kind: Kind, compareCode: string): void {
  emitARM64Unflipped("fcmp", operands.slice(0, -1), kind);
  asm.puts(`cset ${arm64Operand(operands[operands.length - 1], "word")}, ${compareCode}`);
}

function emitARM64Compare(operands: Operands, kind: Kind, compareCode: string): void {
  emitARM64Unflipped(`subs ${arm64GPRName("xzr", kind)}, `, operands.slice(0, -1), kind);
  asm.puts(`csinc ${arm64Operand(operands[operands.length - 1], "word")}, wzr, wzr, ${compareCode}`);
}

const halfWords = new DataView(new ArrayBuffer(8));

function emitARM64MoveImmediate(value: bigint, destination: Node): void {
  halfWords.setBigUint64(0, value, true);
  let numberOfFilledHalfWords = 0;
  let numberOfZeroHalfWords = 0;
  for (let shift = 48; shift >= 0; shift -= 16) {
    const currentValue = halfWords.getUint16(shift / 8, true);
    if (currentValue === 0xffff) ++numberOfFilledHalfWords;
    if (currentValue === 0) ++numberOfZeroHalfWords;
  }
  const fillOtherHalfWordsWithOnes = numberOfFilledHalfWords > numberOfZeroHalfWords;

  const register = arm64Operand(destination, "quad");
  let first = true;
  for (let shift = 48; shift >= 0; shift -= 16) {
    const currentValue = halfWords.getUint16(shift / 8, true);
    if (currentValue === (fillOtherHalfWordsWithOnes ? 0xffff : 0) && (shift !== 0 || !first)) continue;
    const shifted = shift === 0 ? "" : `, lsl #${shift}`;
    if (!first) asm.puts(`movk ${register}, #${currentValue}${shifted}`);
    else if (fillOtherHalfWordsWithOnes) asm.puts(`movn ${register}, #${~currentValue & 0xffff}${shifted}`);
    else asm.puts(`movz ${register}, #${currentValue}${shifted}`);
    first = false;
  }
}

// ARM64Assembler::putSigningLinkRegister() for what lies between the quotes of a string of C.
export const arm64SigningLinkRegister = memoize((text): string[] =>
  text
    .replaceAll("\\t", " ")
    .replace(/\/\*.*?\*\//g, " ")
    .split(/\\[nr]/)
    .flatMap(line => line.replace(/\/\/.*/, "").split(";"))
    .map(instruction => instruction.trim())
    .filter(instruction => instruction !== "")
    .flatMap(arm64InstructionSigningLinkRegister),
);

const linkRegister = /\b(?:[wx]30|lr)\b/i;

function numberIn(text: string): number | undefined {
  const match = /^[,\s]*#?(-?)(0x[0-9a-f]+|0|[1-9]\d*)$/i.exec(text);
  if (match) return match[1] ? -Number(match[2]) : Number(match[2]);
}

function registersIn(text: string): string[] {
  return text.match(/\b(?:[wx]\d+|[bhsdqvz]\d+|w?sp|fp|lr|ip[01])\b/gi) ?? [];
}

function splitOnce(text: string, separator: RegExp): [string, string | undefined] {
  const match = separator.exec(text);
  return match ? [text.slice(0, match.index), text.slice(match.index + match[0].length)] : [text, undefined];
}

function arm64InstructionSigningLinkRegister(instruction: string): string[] {
  const sign = "hint #27"; // PACIBSP
  const authenticate = "hint #31"; // AUTIBSP
  const strip = "hint #7"; // XPACLRI
  const validate = "ldrb wzr, [x30]";

  const labeled = /^([^\s:,#[]+\s*:)\s*(\S.*)$/.exec(instruction);
  if (labeled) return [labeled[1], ...arm64SigningLinkRegister(labeled[2])];
  const [mnemonic, operands = ""] = splitOnce(instruction, /\s+/);
  const hint = /^hint$/i.test(mnemonic) ? numberIn(operands) : undefined;
  const isAuthenticationHint = hint !== undefined && ([7, 8, 10, 12, 14].includes(hint) || (hint >= 24 && hint <= 31));
  if (/^(?:pac(?!ga)|aut|xpac)/i.test(mnemonic) || isAuthenticationHint || instruction === validate) return [];
  if (!linkRegister.test(operands) || /^(?:br|blr|ret|cb[a-z]+|tbn?z|cc?m[pn]|tst|prfu?m)$/i.test(mnemonic)) return [instruction];

  const [, data, address, behind] = /^(.*?)(?:,\s*\[(.*)\](.*))?$/.exec(operands)!;
  const dataIsOnlyLinkRegister = registersIn(data).every(register => linkRegister.test(register));
  if (address === undefined) {
    const compares = /^(?:add|sub|and|bic)s$/i.test(mnemonic) && /^[wx]zr\b/i.test(data);
    const computing =
      /^(?:adrp?|mov[knz]?|mvn|(?:add|sub|adc|sbc|neg|ngc|and|bic)s?|or[nr]|eo[nr]|ls[lr]|asr|ror|extr|[su]?bf[a-z]+|[su]xt[bhw]|cs?(?:el|etm?|inc|inv|neg)|rbit|rev\d*|cl[sz])$/i;
    const isMadeOfItselfAndConstants = computing.test(mnemonic) && dataIsOnlyLinkRegister;
    return compares || isMadeOfItselfAndConstants ? [instruction] : [sign, instruction, authenticate, validate];
  }
  if (!linkRegister.test(data) && registersIn(behind).length === 0) return [instruction];

  const isLoad = /^ld/i.test(mnemonic);
  const isIt = data.split(/,\s*/).map(register => /^(?:x30|lr)$/i.test(register));
  const [base, offset] = splitOnce(address, /,\s*/);
  const index = offset !== undefined && /^(?:[wx]|fp|lr)/i.test(offset) ? offset : undefined;
  const offsetBefore = offset !== undefined && !index ? numberIn(offset) : 0;
  const step = behind === "" ? 0 : behind.trim() === "!" ? offsetBefore : numberIn(behind);
  const movesWholeRegister = /^(?:ld|st)(?:[ut]?r|n?p)$/i.test(mnemonic) && isIt.includes(true);
  if (!movesWholeRegister || offsetBefore === undefined || step === undefined || (isLoad && linkRegister.test(address))) {
    if (/^st(?:[ut]?r[bh]?|n?p)$/i.test(mnemonic)) return [sign, instruction, strip];
    const copiesNothingOut =
      /^ld(?:(?:ap)?[ut]?r(?:s?[bhw])?|t?n?p|psw|ra[ab])$/i.test(mnemonic) ||
      (/^(?:ld|st)[1-4]r?$/i.test(mnemonic) && linkRegister.test(base));
    return [...(copiesNothingOut ? [] : [sign]), instruction, authenticate, validate];
  }
  const offsetAfter = offsetBefore - step;
  const baseIsStackPointer = /^sp$/i.test(base);
  if (
    baseIsStackPointer &&
    !index &&
    isIt.indexOf(true) === isIt.length - 1 &&
    (isLoad ? offsetAfter : offsetBefore) + 8 * isIt.length === 0
  )
    return isLoad ? [instruction, authenticate, validate] : [sign, instruction, strip];

  const add = (to: string, from: string, distance: number) =>
    distance < 0x1000
      ? [`${distance < 0 ? "sub" : "add"} ${to}, ${from}, #${Math.abs(distance)}`]
      : [`add ${to}, ${from}, #${Math.floor(distance / 0x1000)}, lsl #12`, `add ${to}, ${to}, #${distance % 0x1000}`];
  const withAddressBehindWordInX16 = (offsetOfWord: number, middle: string[]) => [
    "stp x16, x17, [sp, #-16]!",
    ...(index ? [`add x16, ${base}, ${index}`] : []),
    ...add("x16", index ? "x16" : base, offsetOfWord + 8 + (baseIsStackPointer ? 16 : 0)),
    ...middle,
    "ldp x16, x17, [sp], #16",
  ];
  let rest = [`${mnemonic} ${data.split(linkRegister).join("xzr")}, [${address}]${behind}`];
  if (isLoad) {
    if (dataIsOnlyLinkRegister) rest = step === 0 ? [] : add(base, base, step);
    const load = ["ldur x17, [x16, #-8]", "hint #14", "mov x30, x17"]; // AUTIB1716
    return [...withAddressBehindWordInX16(offsetBefore + 8 * isIt.indexOf(true), load), ...rest, validate];
  }
  const store = ["mov x17, x30", "hint #10", "stur x17, [x16, #-8]"]; // PACIB1716
  return [...rest, ...isIt.flatMap((is, i) => (is ? withAddressBehindWordInX16(offsetAfter + 8 * i, store) : []))];
}

export function lowerARM64(node: Instruction): void {
  const { codeOrigin, opcode, operands } = node;
  switch (opcode) {
    case "beginSigningLinkRegister":
    case "endSigningLinkRegister": {
      const isOn = opcode === "beginSigningLinkRegister" && target.settings.RETURN_ADDRESS_SIGNING;
      asm.rewriteInstruction = isOn ? arm64SigningLinkRegister : undefined;
      return;
    }
    case "indirectJumpTarget":
      return asm.puts("hint #36"); // BTI j
    case "indirectCallOrJumpTarget":
      return asm.puts("hint #38"); // BTI jc
    case "indirectTailCall":
      return asm.puts("br x16");
    case "addi":
      return emitARM64Add("add", operands, "word");
    case "addis":
      return emitARM64Add("adds", operands, "word");
    case "addp":
      return emitARM64Add("add", operands, "ptr");
    case "addps":
      return emitARM64Add("adds", operands, "ptr");
    case "addq":
      return emitARM64Add("add", operands, "quad");
    case "addlshiftp":
      return emitARM64AddShift("add", operands, "quad");
    case "orlshifti":
      return emitARM64AddShift("orr", operands, "word");
    case "addqs":
      return emitARM64Add("adds", operands, "quad");
    case "subqs":
      return emitARM64Sub("subs", operands, "quad");
    case "adcq":
      return emitARM64TAC("adc", operands, "quad");
    case "sbcq":
      return emitARM64TAC("sbc", operands, "quad");
    case "smulhq":
      return emitARM64TAC("smulh", operands, "quad");
    case "umulhq":
      return emitARM64TAC("umulh", operands, "quad");
    case "andi":
      return emitARM64LogicalTAC("and", operands, "word");
    case "andp":
      return emitARM64LogicalTAC("and", operands, "ptr");
    case "andq":
      return emitARM64LogicalTAC("and", operands, "quad");
    case "ori":
      return emitARM64LogicalTAC("orr", operands, "word");
    case "orp":
      return emitARM64LogicalTAC("orr", operands, "ptr");
    case "orq":
      return emitARM64LogicalTAC("orr", operands, "quad");
    case "orh":
      return emitARM64LogicalTAC("orr", operands, "word"); // not :half because 16-bit registers don't exist on ARM.
    case "xori":
      return emitARM64LogicalTAC("eor", operands, "word");
    case "xorp":
      return emitARM64LogicalTAC("eor", operands, "ptr");
    case "xorq":
      return emitARM64LogicalTAC("eor", operands, "quad");
    case "divi":
      return emitARM64Div("udiv", operands, "word");
    case "divis":
      return emitARM64Div("sdiv", operands, "word");
    case "divq":
      return emitARM64Div("udiv", operands, "quad");
    case "divqs":
      return emitARM64Div("sdiv", operands, "quad");
    case "lshifti":
      return emitARM64Shift("lslv", "ubfm", operands, "word");
    case "lshiftp":
      return emitARM64Shift("lslv", "ubfm", operands, "ptr");
    case "lshiftq":
      return emitARM64Shift("lslv", "ubfm", operands, "quad");
    case "rshifti":
      return emitARM64Shift("asrv", "sbfm", operands, "word");
    case "rshiftp":
      return emitARM64Shift("asrv", "sbfm", operands, "ptr");
    case "rshiftq":
      return emitARM64Shift("asrv", "sbfm", operands, "quad");
    case "urshifti":
      return emitARM64Shift("lsrv", "ubfm", operands, "word");
    case "urshiftp":
      return emitARM64Shift("lsrv", "ubfm", operands, "ptr");
    case "urshiftq":
      return emitARM64Shift("lsrv", "ubfm", operands, "quad");
    case "muli":
      return emitARM64Mul(operands, "word");
    case "mulp":
      return emitARM64Mul(operands, "ptr");
    case "mulq":
      return emitARM64Mul(operands, "quad");
    case "subi":
      return emitARM64Sub("sub", operands, "word");
    case "subp":
      return emitARM64Sub("sub", operands, "ptr");
    case "subq":
      return emitARM64Sub("sub", operands, "quad");
    case "subis":
      return emitARM64Sub("subs", operands, "word");
    case "negi":
      return asm.puts(`sub ${arm64Operand(operands[0], "word")}, wzr, ${arm64Operand(operands[0], "word")}`);
    case "negp":
      return asm.puts(`sub ${arm64Operand(operands[0], "ptr")}, ${arm64GPRName("xzr", "ptr")}, ${arm64Operand(operands[0], "ptr")}`);
    case "negq":
      return asm.puts(`sub ${arm64Operand(operands[0], "quad")}, xzr, ${arm64Operand(operands[0], "quad")}`);
    case "notq":
      return asm.puts(`mvn ${arm64Operand(operands[0], "quad")}, ${arm64Operand(operands[0], "quad")}`);
    case "loadi":
      return emitARM64Access("ldr", "ldur", operands[1], operands[0], "word");
    case "loadis":
      return emitARM64Access("ldrsw", "ldursw", operands[1], operands[0], "quad");
    case "loadp":
      return emitARM64Access("ldr", "ldur", operands[1], operands[0], "ptr");
    case "loadq":
      return emitARM64Access("ldr", "ldur", operands[1], operands[0], "quad");
    case "loadqinc": {
      const address = arm64IndexedLoadStoreAddress("loadqinc", operands[0]);
      return asm.puts(`ldr ${arm64Operand(operands[1], "quad")}, ${arm64Operand(address, "quad")}, ${valueString(operands[2])}`);
    }
    case "loadbinc": {
      const address = arm64IndexedLoadStoreAddress("loadbinc", operands[0]);
      return asm.puts(`ldrb ${arm64Operand(operands[1], "word")}, ${arm64Operand(address, "word")}, ${valueString(operands[2])}`);
    }
    case "loadbpreinc": {
      const address = arm64IndexedLoadStoreAddress("loadbpreinc", operands[0]);
      return asm.puts(`ldrb ${arm64Operand(operands[1], "word")}, [${arm64Operand(address.base, "ptr")}, #${offsetOf(address)}]!`);
    }
    case "storei":
      return emitARM64Unflipped("str", operands, "word");
    case "storep":
      return emitARM64Unflipped("str", operands, "ptr");
    case "storeq":
      return emitARM64Unflipped("str", operands, "quad");
    case "loadb":
      return emitARM64Access("ldrb", "ldurb", operands[1], operands[0], "word");
    case "loadbsi":
      return emitARM64Access("ldrsb", "ldursb", operands[1], operands[0], "word");
    case "loadbsq":
      return emitARM64Access("ldrsb", "ldursb", operands[1], operands[0], "quad");
    case "storeb":
      return emitARM64Unflipped("strb", operands, "word");
    case "loadh":
      return emitARM64Access("ldrh", "ldurh", operands[1], operands[0], "word");
    case "loadhsi":
      return emitARM64Access("ldrsh", "ldursh", operands[1], operands[0], "word");
    case "loadhsq":
      return emitARM64Access("ldrsh", "ldursh", operands[1], operands[0], "quad");
    case "storeh":
      return emitARM64Unflipped("strh", operands, "word");
    case "loadd":
      return emitARM64Access("ldr", "ldur", operands[1], operands[0], "double");
    case "stored":
      return emitARM64Unflipped("str", operands, "double");
    case "loadv":
      return emitARM64Access("ldr", "ldur", operands[1], operands[0], "vector_with_interpretation");
    case "storev":
      return emitARM64Unflipped("str", operands, "vector_with_interpretation");
    case "addd":
      return emitARM64TAC("fadd", operands, "double");
    case "divd":
      return emitARM64TAC("fdiv", operands, "double");
    case "subd":
      return emitARM64TAC("fsub", operands, "double");
    case "muld":
      return emitARM64TAC("fmul", operands, "double");
    case "sqrtd":
      return emitARM64("fsqrt", operands, "double");
    case "bdeq":
      return emitARM64Branch("fcmp", operands, "double", "b.eq");
    case "bdneq": {
      emitARM64Unflipped("fcmp", operands.slice(0, 2), "double");
      const isUnordered = LocalLabel.unique(codeOrigin, "bdneq");
      asm.puts(`b.vs ${new LocalLabelReference(codeOrigin, isUnordered).asmLabel()}`);
      asm.puts(`b.ne ${asmLabel(operands[2])}`);
      return lower(isUnordered);
    }
    case "bdgt":
      return emitARM64Branch("fcmp", operands, "double", "b.gt");
    case "bdgteq":
      return emitARM64Branch("fcmp", operands, "double", "b.ge");
    case "bdlt":
      return emitARM64Branch("fcmp", operands, "double", "b.mi");
    case "bdlteq":
      return emitARM64Branch("fcmp", operands, "double", "b.ls");
    case "bdequn":
      emitARM64Unflipped("fcmp", operands.slice(0, 2), "double");
      asm.puts(`b.vs ${asmLabel(operands[2])}`);
      return asm.puts(`b.eq ${asmLabel(operands[2])}`);
    case "bdnequn":
      return emitARM64Branch("fcmp", operands, "double", "b.ne");
    case "bdgtun":
      return emitARM64Branch("fcmp", operands, "double", "b.hi");
    case "bdgtequn":
      return emitARM64Branch("fcmp", operands, "double", "b.pl");
    case "bdltun":
      return emitARM64Branch("fcmp", operands, "double", "b.lt");
    case "bdltequn":
      return emitARM64Branch("fcmp", operands, "double", "b.le");
    case "td2i":
      return emitARM64("fcvtzs", operands, ["double", "word"]);
    case "bcd2i": {
      // Zero takes the branch, as on x86: it may be -0.
      const scratch = ARM64_EXTRA_FPRS[0];
      emitARM64("fcvtzs", operands.slice(0, 2), ["double", "word"]);
      asm.puts(`cbz ${arm64Operand(operands[1], "word")}, ${asmLabel(operands[2])}`);
      emitARM64("scvtf", [operands[1], scratch], ["word", "double"]);
      return emitARM64Branch("fcmp", [operands[0], scratch, operands[2]], "double", "b.ne");
    }
    case "pop":
      // Note that the operands are in the reverse order of the case for push.
      // This is due to the fact that order matters for pushing and popping, and
      // on platforms that only push/pop one slot at a time they pop their
      // arguments in the reverse order that they were pushed. In order to remain
      // compatible with those platforms we assume here that that's what has been done.

      // So for example, if we did push(A, B, C, D), we would then pop(D, C, B, A).
      // But since the ordering of arguments doesn't change on arm64 between the stp and ldp
      // instructions we need to flip flop the argument positions that were passed to us.
      for (let i = 0; i < operands.length; i += 2)
        asm.puts(`ldp ${arm64Operand(operands[i + 1], "quad")}, ${arm64Operand(operands[i], "quad")}, [sp], #16`);
      return;
    case "popv":
      for (const operand of operands) asm.puts(`ldr ${arm64Operand(operand, "vector_with_interpretation")}, [sp], #16`);
      return;
    case "push":
      for (let i = 0; i < operands.length; i += 2)
        asm.puts(`stp ${arm64Operand(operands[i], "quad")}, ${arm64Operand(operands[i + 1], "quad")}, [sp, #-16]!`);
      return;
    case "pushv":
      for (const operand of operands) asm.puts(`str ${arm64Operand(operand, "vector_with_interpretation")}, [sp, #-16]!`);
      return;
    case "move":
      if (operands[0].isImmediate()) emitARM64MoveImmediate(immediateValue(operands[0]), operands[1]);
      else if (arm64Operand(operands[0], "quad") !== arm64Operand(operands[1], "quad")) emitARM64("mov", operands, "quad");
      return;
    case "moved":
      return emitARM64("fmov", operands, "double");
    case "sxi2p":
      return emitARM64("sxtw", operands, ["word", "ptr"]);
    case "sxi2q":
      return emitARM64("sxtw", operands, ["word", "quad"]);
    case "zxi2p":
      return emitARM64("uxtw", operands, ["word", "ptr"]);
    case "zxi2q":
      return emitARM64("uxtw", operands, ["word", "quad"]);
    case "sxb2i":
      return emitARM64("sxtb", operands, ["word", "word"]);
    case "sxh2i":
      return emitARM64("sxth", operands, ["word", "word"]);
    case "sxb2q":
    case "sxb2p":
      return emitARM64("sxtb", operands, ["word", "quad"]);
    case "sxh2q":
      return emitARM64("sxth", operands, ["word", "quad"]);
    case "nop":
      return asm.puts("nop");
    case "bieq":
    case "bbeq":
      return emitARM64EqualityBranch("cbz", operands, "word", "b.eq");
    case "bpeq":
      return emitARM64EqualityBranch("cbz", operands, "ptr", "b.eq");
    case "bqeq":
      return emitARM64EqualityBranch("cbz", operands, "quad", "b.eq");
    case "bineq":
    case "bbneq":
      return emitARM64EqualityBranch("cbnz", operands, "word", "b.ne");
    case "bpneq":
      return emitARM64EqualityBranch("cbnz", operands, "ptr", "b.ne");
    case "bqneq":
      return emitARM64EqualityBranch("cbnz", operands, "quad", "b.ne");
    case "btiz":
    case "btinz":
    case "btbz":
    case "btbnz":
      return emitARM64TestBitBranch(opcode, operands, "word");
    case "btpz":
    case "btpnz":
      return emitARM64TestBitBranch(opcode, operands, "ptr");
    case "btqz":
    case "btqnz":
      return emitARM64TestBitBranch(opcode, operands, "quad");
    case "bia":
    case "bba":
      return emitARM64Branch("subs wzr, ", operands, "word", "b.hi");
    case "bpa":
      return emitARM64Branch(`subs ${arm64GPRName("xzr", "ptr")}, `, operands, "ptr", "b.hi");
    case "bqa":
      return emitARM64Branch("subs xzr, ", operands, "quad", "b.hi");
    case "biaeq":
    case "bbaeq":
      return emitARM64Branch("subs wzr, ", operands, "word", "b.hs");
    case "bpaeq":
      return emitARM64Branch(`subs ${arm64GPRName("xzr", "ptr")}, `, operands, "ptr", "b.hs");
    case "bqaeq":
      return emitARM64Branch("subs xzr, ", operands, "quad", "b.hs");
    case "bib":
    case "bbb":
      return emitARM64Branch("subs wzr, ", operands, "word", "b.lo");
    case "bpb":
      return emitARM64Branch(`subs ${arm64GPRName("xzr", "ptr")}, `, operands, "ptr", "b.lo");
    case "bqb":
      return emitARM64Branch("subs xzr, ", operands, "quad", "b.lo");
    case "bibeq":
    case "bbbeq":
      return emitARM64Branch("subs wzr, ", operands, "word", "b.ls");
    case "bpbeq":
      return emitARM64Branch(`subs ${arm64GPRName("xzr", "ptr")}, `, operands, "ptr", "b.ls");
    case "bqbeq":
      return emitARM64Branch("subs xzr, ", operands, "quad", "b.ls");
    case "bigt":
    case "bbgt":
      return emitARM64Branch("subs wzr, ", operands, "word", "b.gt");
    case "bpgt":
      return emitARM64Branch(`subs ${arm64GPRName("xzr", "ptr")}, `, operands, "ptr", "b.gt");
    case "bqgt":
      return emitARM64Branch("subs xzr, ", operands, "quad", "b.gt");
    case "bigteq":
    case "bbgteq":
      return emitARM64Branch("subs wzr, ", operands, "word", "b.ge");
    case "bpgteq":
      return emitARM64Branch(`subs ${arm64GPRName("xzr", "ptr")}, `, operands, "ptr", "b.ge");
    case "bqgteq":
      return emitARM64Branch("subs xzr, ", operands, "quad", "b.ge");
    case "bilt":
    case "bblt":
      return emitARM64Branch("subs wzr, ", operands, "word", "b.lt");
    case "bplt":
      return emitARM64Branch(`subs ${arm64GPRName("xzr", "ptr")}, `, operands, "ptr", "b.lt");
    case "bqlt":
      return emitARM64Branch("subs xzr, ", operands, "quad", "b.lt");
    case "bilteq":
    case "bblteq":
      return emitARM64Branch("subs wzr, ", operands, "word", "b.le");
    case "bplteq":
      return emitARM64Branch(`subs ${arm64GPRName("xzr", "ptr")}, `, operands, "ptr", "b.le");
    case "bqlteq":
      return emitARM64Branch("subs xzr, ", operands, "quad", "b.le");
    case "jmp":
      return operands[0].isLabel() ? asm.puts(`b ${asmLabel(operands[0])}`) : emitARM64Unflipped("br", operands, "quad");
    case "call":
      return operands[0].isLabel() ? asm.puts(`bl ${asmLabel(operands[0])}`) : emitARM64Unflipped("blr", operands, "quad");
    case "break":
      return asm.puts('brk #" STRINGIZE_VALUE_OF(WTF_FATAL_CRASH_CODE) "');
    case "ret":
      if (target.settings.RETURN_ADDRESS_SIGNING) asm.puts("hint #31"); // AUTIBSP
      return asm.puts("ret");
    case "tagReturnAddress":
    case "untagReturnAddress": {
      // What arm64e.ts does, in hints. The ones that take a modifier other than sp have it in x16 and the pointer in
      // x17, which hold nothing between two instructions (ARM64_EXTRA_GPRS).
      if (!target.settings.RETURN_ADDRESS_SIGNING || asm.rewriteInstruction) return;
      checkOperandCount(operands, 1);
      const sign = opcode === "tagReturnAddress";
      if (asRegisterID(operands[0]).name === "sp") {
        asm.puts(`hint #${sign ? 27 : 31}`); // PACIBSP, AUTIBSP
      } else {
        asm.puts(`mov x16, ${arm64Operand(operands[0], "quad")}`);
        asm.puts("mov x17, x30");
        asm.puts(`hint #${sign ? 10 : 14}`); // PACIB1716, AUTIB1716
        asm.puts("mov x30, x17");
      }
      // See MacroAssemblerARM64::validateUntaggedPtr().
      if (!sign) asm.puts("ldrb wzr, [x30]");
      return;
    }
    case "tagCodePtr":
      // With a register for the modifier it signs a return address that is not in lr.
      if (!target.settings.RETURN_ADDRESS_SIGNING) return;
      checkOperandCount(operands, 2);
      asm.puts(`mov x16, ${arm64Operand(asRegisterID(operands[1]), "quad")}`);
      asm.puts(`mov x17, ${arm64Operand(asRegisterID(operands[0]), "quad")}`);
      asm.puts("hint #10"); // PACIB1716
      return asm.puts(`mov ${arm64Operand(operands[0], "quad")}, x17`);
    case "removeCodePtrTag":
      if (!target.settings.RETURN_ADDRESS_SIGNING) return;
      checkOperandCount(operands, 1);
      asm.puts("mov x17, x30");
      asm.puts(`mov x30, ${arm64Operand(asRegisterID(operands[0]), "quad")}`);
      asm.puts("hint #7"); // XPACLRI
      asm.puts(`mov ${arm64Operand(operands[0], "quad")}, x30`);
      return asm.puts("mov x30, x17");
    case "cieq":
    case "cbeq":
      return emitARM64Compare(operands, "word", "ne");
    case "cpeq":
      return emitARM64Compare(operands, "ptr", "ne");
    case "cqeq":
      return emitARM64Compare(operands, "quad", "ne");
    case "cineq":
    case "cbneq":
      return emitARM64Compare(operands, "word", "eq");
    case "cpneq":
      return emitARM64Compare(operands, "ptr", "eq");
    case "cqneq":
      return emitARM64Compare(operands, "quad", "eq");
    case "cia":
    case "cba":
      return emitARM64Compare(operands, "word", "ls");
    case "cpa":
      return emitARM64Compare(operands, "ptr", "ls");
    case "cqa":
      return emitARM64Compare(operands, "quad", "ls");
    case "ciaeq":
    case "cbaeq":
      return emitARM64Compare(operands, "word", "lo");
    case "cpaeq":
      return emitARM64Compare(operands, "ptr", "lo");
    case "cqaeq":
      return emitARM64Compare(operands, "quad", "lo");
    case "cib":
    case "cbb":
      return emitARM64Compare(operands, "word", "hs");
    case "cpb":
      return emitARM64Compare(operands, "ptr", "hs");
    case "cqb":
      return emitARM64Compare(operands, "quad", "hs");
    case "cibeq":
    case "cbbeq":
      return emitARM64Compare(operands, "word", "hi");
    case "cpbeq":
      return emitARM64Compare(operands, "ptr", "hi");
    case "cqbeq":
      return emitARM64Compare(operands, "quad", "hi");
    case "cilt":
    case "cblt":
      return emitARM64Compare(operands, "word", "ge");
    case "cplt":
      return emitARM64Compare(operands, "ptr", "ge");
    case "cqlt":
      return emitARM64Compare(operands, "quad", "ge");
    case "cilteq":
    case "cblteq":
      return emitARM64Compare(operands, "word", "gt");
    case "cplteq":
      return emitARM64Compare(operands, "ptr", "gt");
    case "cqlteq":
      return emitARM64Compare(operands, "quad", "gt");
    case "cigt":
    case "cbgt":
      return emitARM64Compare(operands, "word", "le");
    case "cpgt":
      return emitARM64Compare(operands, "ptr", "le");
    case "cqgt":
      return emitARM64Compare(operands, "quad", "le");
    case "cigteq":
    case "cbgteq":
      return emitARM64Compare(operands, "word", "lt");
    case "cpgteq":
      return emitARM64Compare(operands, "ptr", "lt");
    case "cqgteq":
      return emitARM64Compare(operands, "quad", "lt");
    case "peek":
      return asm.puts(`ldr ${arm64Operand(operands[1], "quad")}, [sp, #${immediateValue(operands[0]) * 8n}]`);
    case "poke":
      return asm.puts(`str ${arm64Operand(operands[0], "quad")}, [sp, #${immediateValue(operands[1]) * 8n}]`);
    case "fp2d":
      return emitARM64("fmov", operands, ["ptr", "double"]);
    case "fq2d":
      return emitARM64("fmov", operands, ["quad", "double"]);
    case "fd2p":
      return emitARM64("fmov", operands, ["double", "ptr"]);
    case "fd2q":
      return emitARM64("fmov", operands, ["double", "quad"]);
    case "bo":
      return asm.puts(`b.vs ${asmLabel(operands[0])}`);
    case "bs":
      return asm.puts(`b.mi ${asmLabel(operands[0])}`);
    case "bz":
      return asm.puts(`b.eq ${asmLabel(operands[0])}`);
    case "bnz":
      return asm.puts(`b.ne ${asmLabel(operands[0])}`);
    case "bc":
      return asm.puts(`b.hs ${asmLabel(operands[0])}`);
    case "leai":
      return arm64EmitLea(operands[0], operands[1], "word");
    case "leap":
      return arm64EmitLea(operands[0], operands[1], "ptr");
    case "leaq":
      return arm64EmitLea(operands[0], operands[1], "quad");
    case "smulli":
      return asm.puts(
        `smaddl ${arm64Operand(operands[2], "quad")}, ${arm64Operand(operands[0], "word")}, ${arm64Operand(operands[1], "word")}, xzr`,
      );
    case "memfence":
      return asm.puts("dmb sy");
    case "fence":
      return asm.puts("dmb ish");
    case "bfiq":
      return asm.puts(
        `bfi ${arm64Operand(operands[3], "quad")}, ${arm64Operand(operands[0], "quad")}, ${valueString(operands[1])}, ${valueString(operands[2])}`,
      );
    case "pcrtoaddr": {
      const labelRef = operands[0];
      const label = asmLabel(labelRef);
      const register = arm64Operand(operands[1], "quad");
      const isFar = labelRef instanceof LabelReference && (labelRef.isExternOrGlobal() || labelRef.label.section !== asm.section);
      if (!isFar) return asm.puts(`adr ${register}, ${label}`);
      asm.putStr("#if OS(DARWIN)");
      asm.puts(`adrp ${register}, ${label}@PAGE`);
      asm.puts(`add ${register}, ${register}, ${label}@PAGEOFF`);
      asm.putStr("#else");
      asm.puts(`adrp ${register}, ${label}`);
      asm.puts(`add ${register}, ${register}, :lo12:${label}`);
      return asm.putStr("#endif");
    }
    case "globaladdr": {
      const uid = asm.newUID();
      const label = asmLabel(operands[0]);
      const quad = arm64Operand(operands[1], "quad");
      const word = arm64Operand(operands[1], "word");

      // On Darwin, use Macho-O GOT relocation specifiers, along with
      // the labels required for the .loh directive.
      asm.putStr("#if OS(DARWIN)");
      asm.puts(`Ljsc_llint_loh_adrp_${uid}:`);
      asm.puts(`adrp ${quad}, ${label}@GOTPAGE`);
      asm.puts(`Ljsc_llint_loh_ldr_${uid}:`);

      asm.putStr("#if CPU(ADDRESS32)");
      asm.puts(`ldr ${word}, [${quad}, ${label}@GOTPAGEOFF]`);
      asm.putStr("#else");
      asm.puts(`ldr ${quad}, [${quad}, ${label}@GOTPAGEOFF]`);
      asm.putStr("#endif");

      // On Linux/FreeBSD, use ELF GOT relocation specifiers.
      asm.putStr("#elif OS(LINUX) || OS(FREEBSD)");

      asm.puts(`adrp ${quad}, :got:${label}`);
      asm.putStr("#if CPU(ADDRESS32)");
      asm.puts(`ldr ${word}, [${quad}, :got_lo12:${label}]`);
      asm.putStr("#else");
      asm.puts(`ldr ${quad}, [${quad}, :got_lo12:${label}]`);
      asm.putStr("#endif");

      // On Windows, use COFF-style addressing.
      asm.putStr("#elif OS(WINDOWS)");

      asm.puts(`adrp ${quad}, ${label}`);
      asm.puts(`add ${quad}, ${quad}, :lo12:${label}`);

      // Throw a compiler error everywhere else.
      asm.putStr("#else");
      asm.putStr("#error Missing globaladdr implementation");
      asm.putStr("#endif");

      // On Darwin, also include the .loh directive using the generated labels.
      return asm.deferOSDarwinAction(() => asm.puts(`.loh AdrpLdrGot Ljsc_llint_loh_adrp_${uid}, Ljsc_llint_loh_ldr_${uid}`));
    }
    case "andf":
    case "andd":
      return emitARM64TACWithOperandSuffix("and", operands, "double");
    case "orf":
    case "ord":
      return emitARM64TACWithOperandSuffix("orr", operands, "double");
    case "lrotatei":
    case "lrotateq": {
      const tmp = ARM64_EXTRA_GPRS.at(-1)!;
      return lower(
        new Sequence(codeOrigin, [
          new Instruction(codeOrigin, "move", [operands[0], tmp]),
          new Instruction(codeOrigin, "negq", [tmp]),
          new Instruction(codeOrigin, opcode === "lrotatei" ? "rrotatei" : "rrotateq", [tmp, operands[1]]),
        ]),
      );
    }
    case "rrotatei":
      return emitARM64TAC("ror", operands, "word");
    case "rrotateq":
      return emitARM64TAC("ror", operands, "quad");
    case "loadf":
      return emitARM64Access("ldr", "ldur", operands[1], operands[0], "float");
    case "storef":
      return emitARM64Unflipped("str", operands, "float");
    case "addf":
      return emitARM64TAC("fadd", operands, "float");
    case "divf":
      return emitARM64TAC("fdiv", operands, "float");
    case "subf":
      return emitARM64TAC("fsub", operands, "float");
    case "mulf":
      return emitARM64TAC("fmul", operands, "float");
    case "sqrtf":
      return emitARM64("fsqrt", operands, "float");
    case "floorf":
      return emitARM64("frintm", operands, "float");
    case "floord":
      return emitARM64("frintm", operands, "double");
    case "roundf":
      return emitARM64("frintn", operands, "float");
    case "roundd":
      return emitARM64("frintn", operands, "double");
    case "truncatef":
      return emitARM64("frintz", operands, "float");
    case "truncated":
      return emitARM64("frintz", operands, "double");
    case "truncatef2i":
      return emitARM64("fcvtzu", operands, ["float", "word"]);
    case "truncatef2q":
      return emitARM64("fcvtzu", operands, ["float", "quad"]);
    case "truncated2q":
      return emitARM64("fcvtzu", operands, ["double", "quad"]);
    case "truncated2i":
      return emitARM64("fcvtzu", operands, ["double", "word"]);
    case "truncatef2is":
      return emitARM64("fcvtzs", operands, ["float", "word"]);
    case "truncated2is":
      return emitARM64("fcvtzs", operands, ["double", "word"]);
    case "truncatef2qs":
      return emitARM64("fcvtzs", operands, ["float", "quad"]);
    case "truncated2qs":
      return emitARM64("fcvtzs", operands, ["double", "quad"]);
    case "ci2d":
      return emitARM64("ucvtf", operands, ["word", "double"]);
    case "ci2ds":
      return emitARM64("scvtf", operands, ["word", "double"]);
    case "ci2f":
      return emitARM64("ucvtf", operands, ["word", "float"]);
    case "ci2fs":
      return emitARM64("scvtf", operands, ["word", "float"]);
    case "cq2f":
      return emitARM64("ucvtf", operands, ["quad", "float"]);
    case "cq2fs":
      return emitARM64("scvtf", operands, ["quad", "float"]);
    case "cq2d":
      return emitARM64("ucvtf", operands, ["quad", "double"]);
    case "cq2ds":
      return emitARM64("scvtf", operands, ["quad", "double"]);
    case "cd2f":
      return emitARM64("fcvt", operands, ["double", "float"]);
    case "cf2d":
      return emitARM64("fcvt", operands, ["float", "double"]);
    case "bfeq":
      return emitARM64Branch("fcmp", operands, "float", "b.eq");
    case "bfgt":
      return emitARM64Branch("fcmp", operands, "float", "b.gt");
    case "bflt":
      return emitARM64Branch("fcmp", operands, "float", "b.mi");
    case "bfgtun":
      return emitARM64Branch("fcmp", operands, "float", "b.hi");
    case "bfgtequn":
      return emitARM64Branch("fcmp", operands, "float", "b.pl");
    case "bfltun":
      return emitARM64Branch("fcmp", operands, "float", "b.lt");
    case "bfltequn":
      return emitARM64Branch("fcmp", operands, "float", "b.le");
    case "tzcnti":
      emitARM64("rbit", operands, "word");
      return emitARM64("clz", [operands[1], operands[1]], "word");
    case "tzcntq":
      emitARM64("rbit", operands, "quad");
      return emitARM64("clz", [operands[1], operands[1]], "quad");
    case "lzcnti":
      return emitARM64("clz", operands, "word");
    case "lzcntq":
      return emitARM64("clz", operands, "quad");
    case "absf":
      return emitARM64("fabs", operands, "float");
    case "absd":
      return emitARM64("fabs", operands, "double");
    case "negf":
      return emitARM64("fneg", operands, "float");
    case "negd":
      return emitARM64("fneg", operands, "double");
    case "ceilf":
      return emitARM64("frintp", operands, "float");
    case "ceild":
      return emitARM64("frintp", operands, "double");
    case "cfeq":
      return emitARM64CompareFP(operands, "float", "eq");
    case "cdeq":
      return emitARM64CompareFP(operands, "double", "eq");
    case "cfneq": {
      asm.puts(`mov ${arm64Operand(operands[2], "word")}, wzr`);
      emitARM64Unflipped("fcmp", operands.slice(0, 2), "float");
      const isUnordered = LocalLabel.unique(codeOrigin, "cdneq");
      asm.puts(`b.vs ${new LocalLabelReference(codeOrigin, isUnordered).asmLabel()}`);
      asm.puts(`cset ${arm64Operand(operands[2], "word")}, ne`);
      return lower(isUnordered);
    }
    case "cdneq": {
      asm.puts(`mov ${arm64Operand(operands[2], "word")}, wzr`);
      emitARM64Unflipped("fcmp", operands.slice(0, 2), "double");
      const isUnordered = LocalLabel.unique(codeOrigin, "cdneq");
      asm.puts(`b.vs ${new LocalLabelReference(codeOrigin, isUnordered).asmLabel()}`);
      asm.puts(`cset ${arm64Operand(operands[2], "word")}, ne`);
      return lower(isUnordered);
    }
    case "cfnequn":
      return emitARM64CompareFP(operands, "float", "ne");
    case "cdnequn":
      return emitARM64CompareFP(operands, "double", "ne");
    case "cflt":
      return emitARM64CompareFP(operands, "float", "mi");
    case "cdlt":
      return emitARM64CompareFP(operands, "double", "mi");
    case "cflteq":
      return emitARM64CompareFP(operands, "float", "ls");
    case "cdlteq":
      return emitARM64CompareFP(operands, "double", "ls");
    case "cfgt":
      return emitARM64CompareFP(operands, "float", "gt");
    case "cdgt":
      return emitARM64CompareFP(operands, "double", "gt");
    case "cfgteq":
      return emitARM64CompareFP(operands, "float", "ge");
    case "cdgteq":
      return emitARM64CompareFP(operands, "double", "ge");
    case "fi2f":
      return emitARM64("fmov", operands, ["word", "float"]);
    case "ff2i":
      return emitARM64("fmov", operands, ["float", "word"]);
    case "tls_loadp":
    case "tls_storep": {
      const tmp = arm64Operand(ARM64_EXTRA_GPRS[0], "ptr");
      const [slot, register] = opcode === "tls_loadp" ? operands : [operands[1], operands[0]];
      const offset = slot.isImmediate() ? `#${immediateValue(slot) * 8n}` : `${arm64Operand(slot, "quad")}, lsl #3`;
      asm.puts(`mrs ${tmp}, tpidrro_el0`);
      asm.puts("#if !HAVE(SIMPLIFIED_FAST_TLS_BASE)");
      asm.puts(`bic ${tmp}, ${tmp}, #7`);
      asm.puts("#endif");
      return asm.puts(`${opcode === "tls_loadp" ? "ldr" : "str"} ${arm64Operand(register, "ptr")}, [${tmp}, ${offset}]`);
    }
    case "loadlinkacqb":
      return asm.puts(`ldaxrb ${arm64Operand(operands[1], "word")}, ${arm64Operand(operands[0], "word")}`);
    case "loadlinkacqh":
      return asm.puts(`ldaxrh ${arm64Operand(operands[1], "word")}, ${arm64Operand(operands[0], "word")}`);
    case "loadlinkacqi":
      return asm.puts(`ldaxr ${arm64Operand(operands[1], "word")}, ${arm64Operand(operands[0], "word")}`);
    case "loadlinkacqq":
      return asm.puts(`ldaxr ${arm64Operand(operands[1], "quad")}, ${arm64Operand(operands[0], "quad")}`);
    case "storecondrelb":
      return asm.puts(
        `stlxrb ${arm64Operand(operands[0], "word")}, ${arm64Operand(operands[1], "word")}, ${arm64Operand(operands[2], "word")}`,
      );
    case "storecondrelh":
      return asm.puts(
        `stlxrh ${arm64Operand(operands[0], "word")}, ${arm64Operand(operands[1], "word")}, ${arm64Operand(operands[2], "word")}`,
      );
    case "storecondreli":
      return asm.puts(
        `stlxr ${arm64Operand(operands[0], "word")}, ${arm64Operand(operands[1], "word")}, ${arm64Operand(operands[2], "word")}`,
      );
    case "storecondrelq":
      return asm.puts(
        `stlxr ${arm64Operand(operands[0], "word")}, ${arm64Operand(operands[1], "quad")}, ${arm64Operand(operands[2], "quad")}`,
      );
    case "atomicxchgaddb":
      return emitARM64Atomic("ldaddalb", operands[0], operands[2], operands[1], "word");
    case "atomicxchgaddh":
      return emitARM64Atomic("ldaddalh", operands[0], operands[2], operands[1], "word");
    case "atomicxchgaddi":
      return emitARM64Atomic("ldaddal", operands[0], operands[2], operands[1], "word");
    case "atomicxchgaddq":
      return emitARM64Atomic("ldaddal", operands[0], operands[2], operands[1], "quad");
    case "atomicxchgclearb":
      return emitARM64Atomic("ldclralb", operands[0], operands[2], operands[1], "word");
    case "atomicxchgclearh":
      return emitARM64Atomic("ldclralh", operands[0], operands[2], operands[1], "word");
    case "atomicxchgcleari":
      return emitARM64Atomic("ldclral", operands[0], operands[2], operands[1], "word");
    case "atomicxchgclearq":
      return emitARM64Atomic("ldclral", operands[0], operands[2], operands[1], "quad");
    case "atomicxchgorb":
      return emitARM64Atomic("ldsetalb", operands[0], operands[2], operands[1], "word");
    case "atomicxchgorh":
      return emitARM64Atomic("ldsetalh", operands[0], operands[2], operands[1], "word");
    case "atomicxchgori":
      return emitARM64Atomic("ldsetal", operands[0], operands[2], operands[1], "word");
    case "atomicxchgorq":
      return emitARM64Atomic("ldsetal", operands[0], operands[2], operands[1], "quad");
    case "atomicxchgxorb":
      return emitARM64Atomic("ldeoralb", operands[0], operands[2], operands[1], "word");
    case "atomicxchgxorh":
      return emitARM64Atomic("ldeoralh", operands[0], operands[2], operands[1], "word");
    case "atomicxchgxori":
      return emitARM64Atomic("ldeoral", operands[0], operands[2], operands[1], "word");
    case "atomicxchgxorq":
      return emitARM64Atomic("ldeoral", operands[0], operands[2], operands[1], "quad");
    case "atomicxchgb":
      return emitARM64Atomic("swpalb", operands[0], operands[2], operands[1], "word");
    case "atomicxchgh":
      return emitARM64Atomic("swpalh", operands[0], operands[2], operands[1], "word");
    case "atomicxchgi":
      return emitARM64Atomic("swpal", operands[0], operands[2], operands[1], "word");
    case "atomicxchgq":
      return emitARM64Atomic("swpal", operands[0], operands[2], operands[1], "quad");
    case "atomicweakcasb":
      return emitARM64Atomic("casalb", operands[0], operands[1], operands[2], "word");
    case "atomicweakcash":
      return emitARM64Atomic("casalh", operands[0], operands[1], operands[2], "word");
    case "atomicweakcasi":
      return emitARM64Atomic("casal", operands[0], operands[1], operands[2], "word");
    case "atomicweakcasq":
      return emitARM64Atomic("casal", operands[0], operands[1], operands[2], "quad");
    case "atomicloadb":
      return asm.puts(`ldarb ${arm64Operand(operands[1], "word")}, ${arm64SimpleAddressOperand(operands[0])}`);
    case "atomicloadh":
      return asm.puts(`ldarh ${arm64Operand(operands[1], "word")}, ${arm64SimpleAddressOperand(operands[0])}`);
    case "atomicloadi":
      return asm.puts(`ldar ${arm64Operand(operands[1], "word")}, ${arm64SimpleAddressOperand(operands[0])}`);
    case "atomicloadq":
      return asm.puts(`ldar ${arm64Operand(operands[1], "quad")}, ${arm64SimpleAddressOperand(operands[0])}`);
    case "loadpairq":
    case "loadpairp":
      return emitARM64Pair("ldp", operands[1], operands[2], operands[0], "quad");
    case "loadpairi":
      return emitARM64Pair("ldp", operands[1], operands[2], operands[0], "word");
    case "storepairq":
    case "storepairp":
      return emitARM64Pair("stp", operands[0], operands[1], operands[2], "quad");
    case "storepairi":
      return emitARM64Pair("stp", operands[0], operands[1], operands[2], "word");
    case "loadpaird":
      return emitARM64Pair("ldp", operands[1], operands[2], operands[0], "double");
    case "storepaird":
      return emitARM64Pair("stp", operands[0], operands[1], operands[2], "double");
    case "loadpairv":
      return emitARM64Pair("ldp", operands[1], operands[2], operands[0], "vector_with_interpretation");
    case "storepairv":
      return emitARM64Pair("stp", operands[0], operands[1], operands[2], "vector_with_interpretation");
    case "umovb":
      return asm.puts(`umov ${arm64Operand(operands[0], "word")}, ${arm64Operand(operands[1], "vector")}[${valueString(operands[2])}]`);
    case "umovh":
      return asm.puts(`umov ${arm64Operand(operands[0], "word")}, ${arm64Operand(operands[1], "vector")}[${valueString(operands[2])}]`);
    case "umovi":
      return asm.puts(`umov ${arm64Operand(operands[0], "word")}, ${arm64Operand(operands[1], "vector")}[${valueString(operands[2])}]`);
    case "umovq":
      return asm.puts(`umov ${arm64Operand(operands[0], "quad")}, ${arm64Operand(operands[1], "vector")}[${valueString(operands[2])}]`);
    default:
      return lowerDefault(node);
  }
}

export const backend: Backend = { getModifiedList: getModifiedListARM64, lowerInstruction: lowerARM64 };
