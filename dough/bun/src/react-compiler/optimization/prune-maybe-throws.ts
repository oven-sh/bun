"use on demand";
"use among threads";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ownPosition } from "../../common/traits.ts";
import { CompilerDiagnostic, ThrownCompilerDiagnostic, ThrownCompilerError, coldInvariant } from "../diagnostics/index.ts";
import { assertTerminalSuccessorsExist } from "../hir/assert-terminal-blocks-exist.ts";
import {
  markInstructionIds,
  removeDeadDoWhileStatements,
  removeUnnecessaryTryCatch,
  removeUnreachableForUpdates,
  reversePostorderBlocks,
} from "../hir/cfg-utils.ts";
import { IdMap, idMapInsert_BlockIdHirPlace } from "../hir/id-map.ts";
import {
  ArrayElementKind,
  type BasicBlock,
  type BlockId,
  type HirFunction,
  InstructionKind,
  type InstructionValue,
  InstructionValueKind,
  ObjectPropertyKeyKind,
  ObjectPropertyOrSpreadKind,
  type Place,
  TerminalKind,
  withHandlerOfTerminal,
} from "../hir/index.ts";
import { indexSetContains } from "../index.ts";
import { mergeConsecutiveBlocks } from "./merge-consecutive-blocks.ts";

/** Prune `MaybeThrow` terminals for blocks that cannot throw, then clean up the CFG. */
export function pruneMaybeThrows(func: Pinned<HirFunction>, functions: Lasting<Pinned<HirFunction>[]>): void {
  const terminalMapping = pruneMaybeThrowsImpl(func);
  if (terminalMapping !== null) {
    // If terminals have changed then blocks may have become newly unreachable.
    // Re-run minification of the graph (incl reordering instruction ids).
    pinned(reversePostorderBlocks(func.body));
    removeUnreachableForUpdates(func.body);
    removeDeadDoWhileStatements(func.body);
    removeUnnecessaryTryCatch(func.body);
    markInstructionIds(func.body, func.instructions.all());
    mergeConsecutiveBlocks(func, functions);
    // Rewrite phi operands to reference the updated predecessor blocks
    for (const block of func.body.blocks.valuesMut<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>()) {
      const preds = block.preds;
      const phiUpdates = pinned(new Vec<[usize, Pinned<Vec<[u32, u32]>>]>());
      const phis = block.phis.all();
      for (let phiIdx = 0; phiIdx < phis.length; phiIdx++) {
        const phi = phis[phiIdx];
        const updates = pinned(new Vec<[u32, u32]>());
        const keys = phi.operands.keys<Pinned<Place>, Records<Place>, Place>();
        const entriesValues = phi.operands.entriesValues<Pinned<Place>, Records<Place>, Place>();
        const count = Math.min(keys.length, entriesValues.length);
        for (let i = 0; i < count; i++) {
          const predecessor = keys[i];
          if (!indexSetContains<BlockId, IdMap<BlockId, true>>(preds, predecessor, ownPosition)) {
            let mappedTerminal: BlockId;
            try {
              const blockId = terminalMapping.get(predecessor);
              if (blockId === null) {
                throw new ThrownCompilerError(
                  coldInvariant(
                    "Expected non-existing phi operand's predecessor to have been mapped to a new terminal",
                    `Could not find mapping for predecessor bb${predecessor} in block bb${block.id}`,
                    null,
                  ),
                );
              }
              mappedTerminal = blockId;
            } catch (e) {
              if (!(e instanceof ThrownCompilerError)) throw e;
              throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
            }
            updates.push([predecessor, mappedTerminal]);
          }
        }
        if (updates.length !== 0) phiUpdates.push([phiIdx, updates]);
      }
      const all = phiUpdates.all();
      for (const [phiIdx, updates] of all) {
        const updatesAll = updates.all();
        for (const [oldPred, newPred] of updatesAll) {
          const operand = block.phis.room[phiIdx].operands.shiftRemove_2(oldPred)!;
          idMapInsert_BlockIdHirPlace(block.phis.room[phiIdx].operands, newPred, operand);
        }
      }
    }
    assertTerminalSuccessorsExist(func);
  }
}

function pruneMaybeThrowsImpl(func: Pinned<HirFunction>): Pinned<IdMap<BlockId, BlockId>> | null {
  const terminalMapping = pinned(IdMap.new<u32>());
  const instructions = func.instructions;
  for (const block of func.body.blocks.valuesMut<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>()) {
    const terminal = block.terminal;
    if (terminal.kind !== TerminalKind.MaybeThrow) continue;
    const continuation = terminal.continuation;
    const canThrow = block.instructions.all().some(x => valueMayThrowWhenPruning(instructions.room[x].value));
    if (!canThrow) {
      const source = terminalMapping.get(block.id) ?? block.id;
      terminalMapping.insert(continuation, source);
      // Null out the handler rather than replacing with Goto.
      // Preserving the MaybeThrow makes the continuations clear for
      // BuildReactiveFunction, while nulling out the handler tells us
      // that control cannot flow to the handler.
      const terminal = block.terminal;
      if (terminal.kind === TerminalKind.MaybeThrow) {
        let handler = terminal.handler;
        handler = null;
        block.terminal = withHandlerOfTerminal(block.terminal, handler);
      }
    }
  }
  if (terminalMapping.isEmpty()) return null;
  return terminalMapping;
}

/** A store cannot throw. But a value block ends with one, and its edge keeps the handler behind the fallthrough. */
function valueMayThrowWhenPruning(value: InstructionValue): boolean {
  "use inline";
  return value.kind === InstructionValueKind.StoreLocal || value.kind === InstructionValueKind.StoreContext || valueMayThrow(value);
}

/** Operands are instructions of their own. A spread or a computed key is part of the making, and runs the user's code. */
export function valueMayThrow(value: InstructionValue): boolean {
  switch (value.kind) {
    case InstructionValueKind.DeclareLocal:
    case InstructionValueKind.DeclareContext:
    case InstructionValueKind.Primitive:
    case InstructionValueKind.JSXText:
    case InstructionValueKind.TypeCastExpression:
    case InstructionValueKind.ObjectMethod:
    case InstructionValueKind.FunctionExpression:
    case InstructionValueKind.RegExpLiteral:
    case InstructionValueKind.MetaProperty:
    case InstructionValueKind.Debugger:
    case InstructionValueKind.StartMemoize:
    case InstructionValueKind.FinishMemoize:
      return false;
    case InstructionValueKind.StoreLocal:
      return value.lvalue.kind === InstructionKind.Reassign;
    case InstructionValueKind.StoreContext:
      // To a `const`, or before the declaration.
      return value.lvalue.kind === InstructionKind.Reassign;
    case InstructionValueKind.ArrayExpression:
      return value.elements.all().some(x => x.kind === ArrayElementKind.Spread);
    case InstructionValueKind.ObjectExpression: {
      const found = value.properties.all().some(item => {
        if (item.kind !== ObjectPropertyOrSpreadKind.Property) return true;
        const property = item.value;
        if (property.key.kind === ObjectPropertyKeyKind.Computed) return true;
        return false;
      });
      return found;
    }
    case InstructionValueKind.LoadLocal:
    case InstructionValueKind.LoadContext:
    case InstructionValueKind.Destructure:
    case InstructionValueKind.BinaryExpression:
    case InstructionValueKind.NewExpression:
    case InstructionValueKind.CallExpression:
    case InstructionValueKind.MethodCall:
    case InstructionValueKind.UnaryExpression:
    case InstructionValueKind.JsxExpression:
    case InstructionValueKind.JsxFragment:
    case InstructionValueKind.PropertyStore:
    case InstructionValueKind.PropertyLoad:
    case InstructionValueKind.PropertyDelete:
    case InstructionValueKind.ComputedStore:
    case InstructionValueKind.ComputedLoad:
    case InstructionValueKind.ComputedDelete:
    case InstructionValueKind.LoadGlobal:
    case InstructionValueKind.StoreGlobal:
    case InstructionValueKind.TaggedTemplateExpression:
    case InstructionValueKind.TemplateLiteral:
    case InstructionValueKind.Await:
    case InstructionValueKind.GetIterator:
    case InstructionValueKind.IteratorNext:
    case InstructionValueKind.NextPropertyOf:
    case InstructionValueKind.PrefixUpdate:
    case InstructionValueKind.PostfixUpdate:
    case InstructionValueKind.UnsupportedNode:
      return true;
  }
}

// From src/react_compiler/optimization/prune_maybe_throws.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
//
// Analogous to TS `Optimization/PruneMaybeThrows.ts`.
// What may throw: https://github.com/oxc-project/oxc (Copyright VoidZero Inc. and contributors, MIT License).
