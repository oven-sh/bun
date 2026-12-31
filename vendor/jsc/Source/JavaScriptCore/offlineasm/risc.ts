// Copyright (C) 2011-2020 Apple Inc. All rights reserved.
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

// This file contains utilities that are useful for implementing a backend
// for RISC-like processors (ARM, MIPS, etc).

import { AbsoluteAddress, Address, BaseIndex, Immediate, Instruction, type Node } from "./ast.ts";
import { target } from "./config.ts";
import { isPowerOfTwo } from "./instructions.ts";
import { Tmp, type Lowering, type Pass } from "./opt.ts";

export function hasValue(operand: Node, value: bigint): boolean {
  return operand instanceof Immediate && operand.value === value;
}

export function log2(powerOfTwo: bigint): number {
  return powerOfTwo.toString(2).length - 1;
}

export function checkOperandCount(operands: readonly Node[], count: number): void {
  if (operands.length !== count) throw new Error(`Wrong number of operands: expected ${count} but got ${operands.length}`);
}

function withOperand(node: Instruction, index: number, operand: Node): Instruction {
  if (operand === node.operands[index]) return node;
  const operands = node.operands.slice();
  operands[index] = operand;
  return node.cloneWithNewOperands(operands);
}

// Lowering of simple branch ops. For example:
//
// baddiz foo, bar, baz
//
// will become:
//
// addis foo, bar
// bz baz
export function riscLowerSimpleBranchOps(opcode: string): Lowering | undefined {
  const match = /^b(addi|subi|ori|addp)(.*)/.exec(opcode);
  if (!match) return;
  return (node, newList) => {
    newList.push(new Instruction(node.codeOrigin, match[1] + "s", node.operands.slice(0, -1), node.annotation));
    newList.push(new Instruction(node.codeOrigin, "b" + match[2], node.operands.slice(-1)));
  };
}

// Lowering of complex branch ops. For example:
//
// bmulio foo, bar, baz
//
// becomes:
//
// smulli foo, bar, bar, tmp1
// rshifti bar, 31, tmp2
// bineq tmp1, tmp2, baz
export function riscLowerHardBranchOps(opcode: string): Lowering | undefined {
  if (opcode !== "bmulio") return;
  return (node, newList) => {
    const { codeOrigin, operands } = node;
    const tmp1 = new Tmp(codeOrigin, "gpr");
    const tmp2 = new Tmp(codeOrigin, "gpr");
    newList.push(new Instruction(codeOrigin, "smulli", [operands[0], operands[1], operands[1], tmp1], node.annotation));
    newList.push(new Instruction(codeOrigin, "rshifti", [operands[operands.length - 2], new Immediate(codeOrigin, 31n), tmp2]));
    newList.push(new Instruction(codeOrigin, "bineq", [tmp1, tmp2, operands[operands.length - 1]]));
  };
}

// Lowering of shift ops. For example:
//
// lshifti foo, bar
//
// will become:
//
// andi foo, 31, tmp
// lshifti tmp, bar
export function riscLowerShiftOps(opcode: string): Lowering | undefined {
  if (!/^(l|r|ur)shift[ipq]$/.test(opcode)) return;
  const mask = opcode.endsWith("q") || (opcode.endsWith("p") && target.settings.ADDRESS64) ? 63n : 31n;
  return (node, newList) => {
    const { operands } = node;
    if (operands.length !== 2) checkOperandCount(operands, 3);
    const amount = operands[operands.length - 2];
    if (amount.isImmediate()) return;
    const tmp = new Tmp(amount.codeOrigin, "gpr");
    newList.push(new Instruction(amount.codeOrigin, "andi", [amount, new Immediate(amount.codeOrigin, mask), tmp]));
    newList.push(withOperand(node, operands.length - 2, tmp));
  };
}

export type AddressFilter = (address: Node) => boolean;

function riscLowerMalformedAddressesRecurse(address: Node, list: Node[], isValid: AddressFilter): Node {
  if (isValid(address)) return address;

  const { codeOrigin } = address;
  const tmp = new Tmp(codeOrigin, "gpr");
  const zero = new Immediate(codeOrigin, 0n);
  if (address instanceof Address) {
    list.push(new Instruction(codeOrigin, "move", [address.offset, tmp]));
    list.push(new Instruction(codeOrigin, "addp", [address.base, tmp]));
  } else if (address instanceof BaseIndex) {
    list.push(new Instruction(codeOrigin, "leap", [new BaseIndex(codeOrigin, address.base, address.index, address.scale, zero), tmp]));
    return riscLowerMalformedAddressesRecurse(new Address(codeOrigin, tmp, address.offset), list, isValid);
  } else if (address instanceof AbsoluteAddress) {
    list.push(new Instruction(codeOrigin, "move", [address.address, tmp]));
  }
  return new Address(codeOrigin, tmp, zero);
}

// Lowering of the addresses for which the opcode's filter returns false. For example:
//
// loadp 10000[foo], bar
//
// will become:
//
// move 10000, tmp
// addp foo, tmp
// loadp 0[tmp], bar
export function riscLowerMalformedAddresses(validAddressesOf: (opcode: string) => AddressFilter): Pass {
  return opcode => {
    let isValid: AddressFilter | undefined;
    return (node, newList) => {
      const { operands } = node;
      for (let index = 0; index < operands.length; ++index) {
        if (!operands[index].isAddress()) continue;
        isValid ??= validAddressesOf(opcode);
        node = withOperand(node, index, riscLowerMalformedAddressesRecurse(operands[index], newList, isValid));
      }
      if (newList.length) newList.push(node);
    };
  };
}

// Lowering of misplaced immediates for opcodes in opcodeList. For example, if storei is in opcodeList:
//
// storei 0, [foo]
//
// will become:
//
// move 0, tmp
// storei tmp, [foo]
export function riscLowerMisplacedImmediates(opcodeList: readonly string[]): Pass {
  return opcode => (opcodeList.includes(opcode) ? moveImmediatesToTemporaries(() => false) : undefined);
}

type ImmediateFilter = (value: bigint) => boolean;

function moveImmediatesToTemporaries(isValid: ImmediateFilter): Lowering {
  return (node, newList) => {
    const { operands } = node;
    for (let index = 0; index < operands.length; ++index) {
      const operand = operands[index];
      if (!(operand instanceof Immediate) || isValid(operand.value)) continue;
      if (node.opcode === "emit") throw new Error(`Cannot emit the out of range immediate ${operand.value}`);
      const tmp = new Tmp(operand.codeOrigin, "gpr");
      newList.push(new Instruction(operand.codeOrigin, "move", [operand, tmp]));
      node = withOperand(node, index, tmp);
    }
    if (newList.length) newList.push(node);
  };
}

// Lowering of malformed immediates except when used in a "move" instruction.
// For example:
//
// addp 642641, foo
//
// will become:
//
// move 642641, tmp
// addp tmp, foo
export function riscLowerMalformedImmediates(
  isValid: ImmediateFilter,
  isValidLogical: ImmediateFilter,
  isValidLogical32 = isValidLogical,
): Pass {
  const lowerImmediates = moveImmediatesToTemporaries(isValid);
  return opcode => {
    switch (opcode) {
      case "move":
        return;
      case "addi":
      case "addp":
      case "addq":
      case "addis":
      case "subi":
      case "subp":
      case "subq":
      case "subis":
        return (node, newList) => {
          const { codeOrigin, operands, annotation } = node;
          const first = operands[0];
          if (!(first instanceof Immediate) || isValid(first.value) || !isValid(-first.value) || operands.length !== 2)
            return lowerImmediates(node, newList);
          // risc.rb means to make an add of this, and crashes.
          if (opcode.startsWith("sub")) throw new Error(`Cannot subtract ${first.value}: add ${-first.value} instead`);
          const negated = new Immediate(codeOrigin, -first.value);
          newList.push(new Instruction(codeOrigin, opcode.replace("add", "sub"), [negated, operands[1]], annotation));
        };
      case "muli":
      case "mulp":
      case "mulq":
        return (node, newList) => {
          const { codeOrigin, operands, annotation } = node;
          const first = operands[0];
          if (!(first instanceof Immediate)) return lowerImmediates(node, newList);
          // A multiply by 2^n for n at or beyond the operand width is a defined truncation to
          // zero, but the equivalent shift is not encodable, so leave those to the move below.
          const shiftWidth = opcode === "muli" ? 32 : 64;
          const isShift = first.value > 1n && isPowerOfTwo(first.value) && log2(first.value) < shiftWidth;
          if (isShift && (operands.length === 2 || operands.length === 3)) {
            const shift = new Immediate(codeOrigin, BigInt(log2(first.value)));
            const shiftOperands = operands.length === 2 ? [shift, operands[1]] : [operands[1], shift, operands[2]];
            newList.push(new Instruction(codeOrigin, opcode.replace("mul", "lshift"), shiftOperands, annotation));
          } else {
            const tmp = new Tmp(codeOrigin, "gpr");
            newList.push(new Instruction(codeOrigin, "move", [first, tmp], annotation));
            newList.push(new Instruction(codeOrigin, opcode, operands.with(0, tmp)));
          }
        };
      case "ori":
      case "orh":
      case "oris":
      case "xori":
      case "andi":
      case "btis":
      case "btiz":
      case "btinz":
      case "btbs":
      case "btbz":
      case "btbnz":
      case "tis":
      case "tiz":
      case "tinz":
      case "tbs":
      case "tbz":
      case "tbnz":
        return moveImmediatesToTemporaries(isValidLogical32);
      case "orp":
      case "xorp":
      case "andp":
      case "btps":
      case "btpz":
      case "btpnz":
      case "tps":
      case "tpz":
      case "tpnz":
        return moveImmediatesToTemporaries(target.settings.ADDRESS64 ? isValidLogical : isValidLogical32);
      case "orq":
      case "xorq":
      case "andq":
      case "btqs":
      case "btqz":
      case "btqnz":
      case "tqs":
      case "tqz":
      case "tqnz":
        return moveImmediatesToTemporaries(isValidLogical);
      default:
        return lowerImmediates;
    }
  };
}

export function riscLowerOperandToRegister(node: Instruction, list: Node[], operandIndex: number, suffix: string): Node {
  const operand = node.operands[operandIndex];
  if (!operand.isAddress()) return operand;

  const tmp = new Tmp(node.codeOrigin, suffix === "d" ? "fpr" : "gpr");
  list.push(new Instruction(node.codeOrigin, "load" + suffix, [operand, tmp]));
  return tmp;
}

function riscLowerOperandsToRegisters(suffix: string): Lowering {
  return (node, newList) => {
    const { operands } = node;
    const last = operands.length - 1;
    for (let index = 0; index <= last; ++index) {
      if (operands[index].isAddress()) node = withOperand(node, index, riscLowerOperandToRegister(node, newList, index, suffix));
    }
    if (newList.length === 0) return;
    newList.push(node);
    if (operands[last].isAddress()) newList.push(new Instruction(node.codeOrigin, "store" + suffix, [node.operands[last], operands[last]]));
  };
}

function misplacedAddressSuffix(opcode: string): string | undefined {
  if (/^(addi|addis|andi|lshifti|muli|negi|noti|ori|oris|rshifti|urshifti|subi|subis|xori)$|^(bi|bti|ci|ti)/.test(opcode)) return "i";
  if (opcode === "orh") return "h";
  if (/^(addp|andp|lshiftp|mulp|negp|orp|rshiftp|urshiftp|subp|xorp)$|^(bp|btp|cp)/.test(opcode)) return "p";
  if (/^(addq|andq|lshiftq|mulq|negq|orq|rshiftq|urshiftq|subq|xorq)$|^(bq|btq|cq)/.test(opcode)) return "q";
  if (/^(bbeq|bbneq|bba|bbaeq|bbb|bbbeq|btbz|btbnz|tbz|tbnz|cbeq|cbneq|cba|cbaeq|cbb|cbbeq)$/.test(opcode)) return "b";
  if (/^(bbgt|bbgteq|bblt|bblteq|btbs|tbs|cbgt|cbgteq|cblt|cblteq)$/.test(opcode)) return "bs";
  if (/^(addd|divd|subd|muld|sqrtd)$|^bd/.test(opcode)) return "d";
}

// Lowering of misplaced addresses. For example:
//
// addi foo, [bar]
//
// will become:
//
// loadi [bar], tmp
// addi foo, tmp
// storei tmp, [bar]
//
// Another example:
//
// addi [foo], bar
//
// will become:
//
// loadi [foo], tmp
// addi tmp, bar
export function riscLowerMisplacedAddresses(opcode: string): Lowering | undefined {
  const suffix = misplacedAddressSuffix(opcode);
  if (suffix) return riscLowerOperandsToRegisters(suffix);
  if (opcode !== "jmp" && opcode !== "call") return;
  // A tag has been dropped by now, or is the backend's to lower.
  return (node, newList) => {
    if (node.operands[0].isAddress()) newList.push(node.cloneWithNewOperands([riscLowerOperandToRegister(node, newList, 0, "p")]));
  };
}

// Lowering of the not instruction. The following:
//
// noti t0
//
// becomes:
//
// xori -1, t0
export function riscLowerNot(opcode: string): Lowering | undefined {
  if (opcode !== "noti" && opcode !== "notp") return;
  return (node, newList) => {
    const { codeOrigin, operands } = node;
    checkOperandCount(operands, 1);
    newList.push(new Instruction(codeOrigin, opcode.replace("not", "xor"), [new Immediate(codeOrigin, -1n), operands[0]]));
  };
}

// Lowering of complex branch ops on 64-bit. For example:
//
// bmulio foo, bar, baz
//
// becomes:
//
// smulli foo, bar, bar
// rshiftp bar, 32, tmp1
// rshifti bar, 31, tmp2
// zxi2p bar, bar
// bineq tmp1, tmp2, baz
export function riscLowerHardBranchOps64(opcode: string): Lowering | undefined {
  if (opcode !== "bmulio") return;
  return (node, newList) => {
    const { codeOrigin, operands } = node;
    const tmp1 = new Tmp(codeOrigin, "gpr");
    const tmp2 = new Tmp(codeOrigin, "gpr");
    newList.push(new Instruction(codeOrigin, "smulli", [operands[0], operands[1], operands[1]]));
    newList.push(new Instruction(codeOrigin, "rshiftp", [operands[1], new Immediate(codeOrigin, 32n), tmp1]));
    newList.push(new Instruction(codeOrigin, "rshifti", [operands[1], new Immediate(codeOrigin, 31n), tmp2]));
    newList.push(new Instruction(codeOrigin, "zxi2p", [operands[1], operands[1]]));
    newList.push(new Instruction(codeOrigin, "bineq", [tmp1, tmp2, operands[2]]));
  };
}

const testOpcodes = new Map<string, [andOpcode: string, branchOpcode: string]>([
  ["btis", ["andi", "bilt"]],
  ["btiz", ["andi", "bieq"]],
  ["btinz", ["andi", "bineq"]],
  ["btps", ["andp", "bplt"]],
  ["btpz", ["andp", "bpeq"]],
  ["btpnz", ["andp", "bpneq"]],
  ["btqs", ["andq", "bqlt"]],
  ["btqz", ["andq", "bqeq"]],
  ["btqnz", ["andq", "bqneq"]],
  ["btbs", ["andi", "bblt"]],
  ["btbz", ["andi", "bbeq"]],
  ["btbnz", ["andi", "bbneq"]],
  ["tis", ["andi", "cilt"]],
  ["tiz", ["andi", "cieq"]],
  ["tinz", ["andi", "cineq"]],
  ["tps", ["andp", "cplt"]],
  ["tpz", ["andp", "cpeq"]],
  ["tpnz", ["andp", "cpneq"]],
  ["tqs", ["andq", "cqlt"]],
  ["tqz", ["andq", "cqeq"]],
  ["tqnz", ["andq", "cqneq"]],
  ["tbs", ["andi", "cblt"]],
  ["tbz", ["andi", "cbeq"]],
  ["tbnz", ["andi", "cbneq"]],
]);

// Lowering of the test instructions for which `backendFilter` returns false. For example:
//
// btiz t0, t1, .foo
//
// becomes:
//
// andi t0, t1, tmp
// bieq tmp, 0, .foo
//
// and another example:
//
// tiz t0, t1, t2
//
// becomes:
//
// andi t0, t1, tmp
// cieq tmp, 0, t2
export function riscLowerTest(backendFilter: (node: Instruction) => boolean): Pass {
  return opcode => {
    const opcodes = testOpcodes.get(opcode);
    if (opcodes === undefined) return;
    const [andOpcode, branchOpcode] = opcodes;
    return (node, newList) => {
      const { codeOrigin, operands } = node;

      let tested = operands[0];
      if (operands.length !== 2) {
        checkOperandCount(operands, 3);
        if (backendFilter(node)) return;
        if (hasValue(operands[0], -1n)) {
          tested = operands[1];
        } else if (!hasValue(operands[1], -1n)) {
          tested = new Tmp(codeOrigin, "gpr");
          newList.push(new Instruction(codeOrigin, andOpcode, [operands[0], operands[1], tested]));
        }
      }
      newList.push(new Instruction(codeOrigin, branchOpcode, [tested, new Immediate(codeOrigin, 0n), operands[operands.length - 1]]));
    };
  };
}

export function riscDropTags(opcode: string): Lowering | undefined {
  if (opcode !== "jmp" && opcode !== "call") return;
  // Delete the extra pointer tagging arguments, otherwise riscLowerMalformedImmediates will pointlessly load them in a register.
  return (node, newList) => {
    if (node.operands.length > 1) newList.push(new Instruction(node.codeOrigin, opcode, [node.operands[0]]));
  };
}
