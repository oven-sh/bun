"use on demand";
"use among threads";
import { Vec, pinned } from "../../../rust/vec.ts";
import { REF_NONE } from "../../ast/index.ts";
import "../../model/rustc-hash.ts";
import type { HashSet } from "../../model/std/collections/hash/set.ts";
import type { Environment } from "../hir/environment.ts";
import {
  type BasicBlock,
  type FunctionId,
  type HirFunction,
  type IdentifierId,
  type InstructionValue,
  InstructionValueKind,
  NonLocalBinding,
  NonLocalKindTag,
  type OfIdentifierId,
  instructionValueLoc,
} from "../hir/index.ts";
import { placeholderFunction } from "../ssa/enter-ssa.ts";

/**
 * Outline anonymous function expressions that have no captured context variables.
 *
 * Ported from TS `outlineFunctions` in `Optimization/OutlineFunctions.ts`.
 */
export function outlineFunctions(
  func: Pinned<HirFunction>,
  env: Pinned<Environment>,
  fbtOperands: Pinned<HashSet<IdentifierId, typeof OfIdentifierId>>,
): void {
  if (!env.hasStack()) return;
  // Collect per-instruction actions to maintain depth-first name allocation order.
  // Each entry: (instr index, function_id to recurse into, should_outline)
  const actions = pinned(new Vec<Action>());
  for (const block of func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>()) {
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      const lvalueId = instr.lvalue.identifier;
      const x = instr.value;
      if (x.kind === InstructionValueKind.FunctionExpression) {
        const loweredFunc = x.loweredFunc;
        const innerFunc = env.functions.room[loweredFunc.func];
        // Check outlining conditions (TS only checks func.id === null, not name):
        // 1. No captured context variables
        // 2. Anonymous (no explicit id on the inner function)
        // 3. Not an fbt operand
        let holds: boolean = innerFunc.context.length === 0 && innerFunc.id === null;
        if (holds) {
          holds = !fbtOperands.has(lvalueId);
        }
        if (holds) {
          // Recurse into object methods (but don't outline them)
          actions.push({ kind: ActionKind.RecurseAndOutline, instrIdx: instrId, functionId: loweredFunc.func });
        } else {
          actions.push({ kind: ActionKind.Recurse, value: loweredFunc.func });
        }
      } else if (x.kind === InstructionValueKind.ObjectMethod) {
        actions.push({ kind: ActionKind.Recurse, value: x.loweredFunc.func });
      }
    }
  }
  // Process actions sequentially: for each instruction, recurse first (depth-first),
  // then generate name and outline. This matches TS ordering where inner functions
  // get names allocated before outer ones.
  for (const action of actions.all()) {
    if (action.kind === ActionKind.Recurse) {
      const functionId = action.value;
      const innerFunc = env.functions.room[functionId];
      env.functions.room[functionId] = placeholderFunction();
      outlineFunctions(innerFunc, env, fbtOperands);
      env.functions.room[functionId] = innerFunc;
    } else {
      const { instrIdx, functionId } = action;
      // First recurse into the inner function (depth-first)
      const innerFunc = env.functions.room[functionId];
      env.functions.room[functionId] = placeholderFunction();
      outlineFunctions(innerFunc, env, fbtOperands);
      env.functions.room[functionId] = innerFunc;
      // Then generate the name and outline (after recursion, matching TS order)
      const generatedName = env.generateGloballyUniqueIdentifierName(
        env.functions.room[functionId].id ?? env.functions.room[functionId].nameHint ?? null,
      );
      // Set the id on the inner function
      env.functions.room[functionId].id = generatedName;
      // Outline the function
      const outlinedFunc = pinned(env.functions.room[functionId].clone());
      env.outlineFunction(outlinedFunc, null);
      // Replace the instruction value with LoadGlobal
      const loc = instructionValueLoc(func.instructions.room[instrIdx].value);
      func.instructions.room[instrIdx].value = {
        kind: InstructionValueKind.LoadGlobal,
        binding: new NonLocalBinding(REF_NONE, { kind: NonLocalKindTag.Global, name: generatedName }),
        loc,
      } as InstructionValue;
    }
  }
}

const enum ActionKind {
  /** Recurse into an inner function (FunctionExpression or ObjectMethod) */
  Recurse,
  /** Recurse then outline a FunctionExpression */
  RecurseAndOutline,
}
type Action =
  | { readonly kind: ActionKind.Recurse; readonly value: FunctionId }
  | { readonly kind: ActionKind.RecurseAndOutline; readonly instrIdx: usize; readonly functionId: FunctionId };

// From src/react_compiler/optimization/outline_functions.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
