// Copyright (C) 2011 Apple Inc. All rights reserved.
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

// "Optimization" passes. These are used to lower the representation for
// backends that cannot handle some of our higher-level instructions.

import { Address, BaseIndex, Instruction, Node, type CodeOrigin, type SpecialRegister } from "./ast.ts";

type TmpKind = "gpr" | "fpr";

// A temporary - a variable that will be allocated to a register after we're done.
export class Tmp extends Node {
  declare readonly kind: TmpKind;
  declare lastMention: number;
  declare register: SpecialRegister | undefined;

  constructor(codeOrigin: CodeOrigin, kind: TmpKind) {
    super(codeOrigin);
    this.kind = kind;
    this.lastMention = -1;
    this.register = undefined;
  }

  dump(): string {
    return "$tmp";
  }

  override isRegister(): boolean {
    return true;
  }
}

type ScratchRegisters = Record<TmpKind, readonly SpecialRegister[]>;

function mentionTemporaries(operand: Node, position: number): void {
  if (operand instanceof Tmp) {
    operand.lastMention = position;
  } else if (operand instanceof Address) {
    mentionTemporaries(operand.base, position);
  } else if (operand instanceof BaseIndex) {
    mentionTemporaries(operand.base, position);
    mentionTemporaries(operand.index, position);
  }
}

// Assigns registers to temporaries, by finding which temporaries interfere
// with each other. Note that this relies on temporary live ranges not crossing
// basic block boundaries.
class RegisterAllocator {
  private readonly registers: ScratchRegisters;
  private readonly busyUntil = new Map<SpecialRegister, number>();

  constructor(registers: ScratchRegisters) {
    this.registers = registers;
  }

  assignFrom(list: Node[], start: number): void {
    for (let position = start; position < list.length; ++position) {
      const node = list[position];
      if (node instanceof Instruction) for (let i = 0; i < node.operands.length; ++i) mentionTemporaries(node.operands[i], position);
    }

    for (let position = start; position < list.length; ++position) {
      const node = list[position];
      if (!(node instanceof Instruction)) continue;
      const operands = node.operands.slice();
      for (let i = 0; i < operands.length; ++i) operands[i] = this.replaceTemporariesWithRegisters(operands[i], position);
      list[position] = node.cloneWithNewOperands(operands);
    }
  }

  private replaceTemporariesWithRegisters(operand: Node, position: number): Node {
    if (operand instanceof Tmp) return (operand.register ??= this.allocate(operand, position));
    if (!(operand instanceof Address || operand instanceof BaseIndex)) return operand;
    const base = this.replaceTemporariesWithRegisters(operand.base, position);
    if (operand instanceof Address) return base === operand.base ? operand : new Address(operand.codeOrigin, base, operand.offset);
    const index = this.replaceTemporariesWithRegisters(operand.index, position);
    return new BaseIndex(operand.codeOrigin, base, index, operand.scale, operand.offset);
  }

  private allocate(tmp: Tmp, position: number): SpecialRegister {
    const candidates = this.registers[tmp.kind];
    for (let index = candidates.length - 1; index >= 0; --index) {
      const register = candidates[index];
      if ((this.busyUntil.get(register) ?? -1) >= position) continue;
      this.busyUntil.set(register, tmp.lastMention);
      return register;
    }
    throw new Error(`Could not allocate register to temporary at ${tmp.codeOrigin}`);
  }
}

export function assignRegistersToTemporaries(list: readonly Node[], registers: ScratchRegisters): Node[] {
  const newList = list.slice();
  new RegisterAllocator(registers).assignFrom(newList, 0);
  return newList;
}

export function memoize<T extends {} | null>(compute: (text: string) => T): (text: string) => T {
  const results = new Map<string, T>();
  return text => {
    let result = results.get(text);
    if (result === undefined) results.set(text, (result = compute(text)));
    return result;
  };
}

/** Appends what `node` becomes to `newList`. If it appends nothing, `node` stays as it is. */
export type Lowering = (node: Instruction, newList: Node[]) => void;

/** Is asked once for each opcode, so it can afford regular expressions. Returns nothing for an opcode that it leaves alone. */
export type Pass = (opcode: string) => Lowering | undefined;

interface Step {
  passIndex: number;
  lower: Lowering;
  next: Step | null;
}

/**
 * Does what running each pass over the whole list in turn would, in one walk that takes an instruction only through the passes
 * for its opcode. With `registers` it also assigns those to the temporaries that the passes make: `list` must not have any.
 */
export function runPasses(list: readonly Node[], passes: readonly Pass[], registers?: ScratchRegisters): Node[] {
  const firstStepFor = memoize(opcode => {
    let next: Step | null = null;
    for (let passIndex = passes.length - 1; passIndex >= 0; --passIndex) {
      const lower = passes[passIndex](opcode);
      if (lower) next = { passIndex, lower, next };
    }
    return next;
  });

  const result: Node[] = [];
  let newList: Node[] = [];
  function run(node: Node, firstPassIndex: number): void {
    if (node instanceof Instruction) {
      for (let step = firstStepFor(node.opcode); step !== null; step = step.next) {
        if (step.passIndex < firstPassIndex) continue;
        step.lower(node, newList);
        if (newList.length === 0) continue;
        const replacement = newList;
        newList = [];
        for (let i = 0; i < replacement.length; ++i) run(replacement[i], step.passIndex + 1);
        return;
      }
    }
    result.push(node);
  }

  const allocator = registers && new RegisterAllocator(registers);
  let index = 0;
  try {
    for (; index < list.length; ++index) {
      const start = result.length;
      run(list[index], 0);
      if (result[start] !== list[index] || result.length > start + 1) allocator?.assignFrom(result, start);
    }
  } catch (error) {
    if (error instanceof Error) error.message += ` (due to ${list[index].codeOrigin})`;
    throw error;
  }
  return result;
}
