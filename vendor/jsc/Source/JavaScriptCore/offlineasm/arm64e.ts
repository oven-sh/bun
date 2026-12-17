// Copyright (C) 2018-2020 Apple Inc. All rights reserved.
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
// THIS SOFTWARE IS PROVIDED BY APPLE INC. ``AS IS'' AND ANY
// EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
// IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
// PURPOSE ARE DISCLAIMED.  IN NO EVENT SHALL APPLE INC. OR
// CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
// EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
// PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
// PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY
// OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
// (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
// OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

import { asRegisterID, checkRegister, emitARM64, emitARM64Unflipped, getModifiedListARM64Common, lowerARM64 } from "./arm64.ts";
import { asm } from "./assembler.ts";
import { Address, Immediate, immediateValue, Instruction, RegisterID, type Node, type Sequence } from "./ast.ts";
import type { Backend } from "./backends.ts";
import { Tmp, type Lowering } from "./opt.ts";
import { checkOperandCount, hasValue, riscLowerMisplacedAddresses, riscLowerOperandToRegister } from "./risc.ts";

// FIXME: This is fragile and needs to match the enum value in PtrTag.h.
const CFunctionPtrTag = 1n;

function getModifiedListARM64E({ list, codeOrigin }: Sequence): readonly Node[] {
  return getModifiedListARM64Common(list, codeOrigin, lowerMisplacedAddressesARM64E, lowerMisplacedAddressesARM64E);
}

function checkAddressDiversified(operand: Node): void {
  if (!hasValue(operand, 1n)) throw new Error(`Expected AddressDiversified but got '${operand.dump()}'`);
}

function tagInTopBits(tag: Node): Immediate {
  const value = immediateValue(tag);
  if (value > 0xffffn) throw new Error(`Tag ${value} does not fit in 16 bits`);
  return new Immediate(tag.codeOrigin, value << 48n);
}

function emitToTemporary(node: Instruction, newList: Node[], opcode: string, ...sources: Node[]): Tmp {
  const tmp = new Tmp(node.codeOrigin, "gpr");
  newList.push(new Instruction(node.codeOrigin, opcode, [...sources, tmp], node.annotation));
  return tmp;
}

function lowerJumpOrCall(node: Instruction, newList: Node[]): void {
  const { codeOrigin, operands, annotation } = node;
  if (operands.length === 3) {
    checkAddressDiversified(operands[2]);
    if (!operands[0].isAddress()) throw new Error(`Expected an address but got '${operands[0].dump()}'`);
    const address = emitToTemporary(node, newList, "leap", operands[0]);
    const target = emitToTemporary(node, newList, "loadp", new Address(codeOrigin, address, new Immediate(codeOrigin, 0n)));
    const tag = emitToTemporary(node, newList, "move", tagInTopBits(operands[1]));
    newList.push(new Instruction(codeOrigin, "xorp", [address, tag], annotation));
    newList.push(node.cloneWithNewOperands([target, tag]));
  } else if (operands.length > 1) {
    const isUsable = hasValue(operands[1], CFunctionPtrTag) || operands[1] instanceof RegisterID || operands[1] instanceof Tmp;
    const tag = isUsable ? operands[1] : emitToTemporary(node, newList, "move", operands[1]);
    newList.push(node.cloneWithNewOperands([riscLowerOperandToRegister(node, newList, 0, "p"), tag]));
  } else if (operands[0].isAddress()) {
    newList.push(node.cloneWithNewOperands([riscLowerOperandToRegister(node, newList, 0, "p")]));
  }
}

function lowerTagCodePtr(node: Instruction, newList: Node[]): void {
  const { codeOrigin, operands, annotation } = node;
  const pointer = asRegisterID(operands[0]);
  if (operands.length === 4) {
    checkRegister(operands[3]);
    checkAddressDiversified(operands[2]);
    const tag = operands[1].isRegister()
      ? emitToTemporary(node, newList, "lshiftq", operands[1], new Immediate(codeOrigin, 48n))
      : emitToTemporary(node, newList, "move", tagInTopBits(operands[1]));
    newList.push(new Instruction(codeOrigin, "xorp", [operands[3], tag], annotation));
    newList.push(node.cloneWithNewOperands([pointer, tag]));
  } else if (operands.length === 2 && operands[1].isImmediate()) {
    newList.push(node.cloneWithNewOperands([pointer, emitToTemporary(node, newList, "move", operands[1])]));
  }
}

function lowerUntagArrayPtr(node: Instruction, newList: Node[]): void {
  const { codeOrigin, operands, annotation } = node;
  checkOperandCount(operands, 2);
  const newOperands = operands.map(operand => (operand.isAddress() ? emitToTemporary(node, newList, "loadp", operand) : operand));
  newList.push(node.cloneWithNewOperands(newOperands));
  if (operands[1].isAddress()) newList.push(new Instruction(codeOrigin, "storep", [newOperands[1], operands[1]], annotation));
}

function lowerMisplacedAddressesARM64E(opcode: string): Lowering | undefined {
  switch (opcode) {
    case "jmp":
    case "call":
      return lowerJumpOrCall;
    case "tagCodePtr":
      return lowerTagCodePtr;
    case "untagArrayPtr":
      return lowerUntagArrayPtr;
    default:
      return riscLowerMisplacedAddresses(opcode);
  }
}

function lowerARM64E(node: Instruction): void {
  const { operands } = node;
  switch (node.opcode) {
    case "call":
      if (operands.length === 1 || operands[0].isLabel()) return lowerARM64(node);
      if (hasValue(operands[1], CFunctionPtrTag)) return emitARM64Unflipped("blraaz", [operands[0]], "ptr");
      return emitARM64Unflipped("blrab", operands, "ptr");
    case "jmp":
      if (operands.length === 1 || operands[0].isLabel()) return lowerARM64(node);
      if (hasValue(operands[1], CFunctionPtrTag)) return emitARM64Unflipped("braaz", [operands[0]], "ptr");
      return emitARM64Unflipped("brab", operands, "ptr");
    case "tagCodePtr":
      checkOperandCount(operands, 2);
      operands.forEach(checkRegister);
      return emitARM64Unflipped("pacib", operands, "ptr");
    case "tagReturnAddress":
      return asRegisterID(operands[0]).name === "sp" ? asm.puts("pacibsp") : emitARM64Unflipped("pacib lr,", operands, "ptr");
    case "untagReturnAddress":
      return asRegisterID(operands[0]).name === "sp" ? asm.puts("autibsp") : emitARM64Unflipped("autib lr,", operands, "ptr");
    case "removeCodePtrTag":
      asRegisterID(operands[0]);
      return emitARM64Unflipped("xpaci ", operands, "ptr");
    case "untagArrayPtr":
      return emitARM64("autdb ", operands, "ptr");
    case "removeArrayPtrTag":
      asRegisterID(operands[0]);
      return emitARM64Unflipped("xpacd ", operands, "ptr");
    case "ret":
      return asm.puts("retab");
    default:
      return lowerARM64(node);
  }
}

export const backend: Backend = { getModifiedList: getModifiedListARM64E, lowerInstruction: lowerARM64E };
