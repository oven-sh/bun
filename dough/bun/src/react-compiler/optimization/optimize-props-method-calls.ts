"use on demand";
"use among threads";
import { unreachable } from "../../../rust/core.ts";
import { Vec } from "../../../rust/vec.ts";
import { CallKind } from "../../ast/e.ts";
import type { Environment } from "../hir/environment.ts";
import { type BasicBlock, type HirFunction, type InstructionValue, InstructionValueKind, isPropsType } from "../hir/index.ts";

export function optimizePropsMethodCalls(func: Pinned<HirFunction>, env: Pinned<Environment>): void {
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      const x = instr.value;
      if (x.kind === InstructionValueKind.MethodCall) {
        const receiver = x.receiver;
        const identifier = env.identifiers.room[receiver.identifier];
        const ty = env.types.room[identifier.type_];
        if (isPropsType(ty)) {
          // Take the old value out, replacing with a temporary.
          // The if-let is guaranteed to match since we checked above.
          const instructionValue = instr.value;
          instr.value = { kind: InstructionValueKind.Debugger, loc: null } as InstructionValue;
          if (instructionValue.kind === InstructionValueKind.MethodCall) {
            instr.value = {
              kind: InstructionValueKind.CallExpression,
              callee: instructionValue.property,
              args: instructionValue.args,
              bunKind: CallKind.AsPrinted,
              loc: instructionValue.loc,
            } as InstructionValue;
          } else {
            unreachable();
          }
        }
      }
    }
  }
}

// From src/react_compiler/optimization/optimize_props_method_calls.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
