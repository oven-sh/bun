"use on demand";
"use among threads";
import { caught, failureOf } from "../../../rust/core.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { subarray } from "dough";
import { astAllocVec2, astAllocVecFromSlice } from "../../bun-alloc/index.ts";
import { ownPosition } from "../../common/traits.ts";
import { GENERATED_SOURCE, ThrownCompilerDiagnostic } from "../diagnostics/index.ts";
import { createTemporaryPlace, markInstructionIds, markPredecessors, reversePostorderBlocks } from "../hir/cfg-utils.ts";
import type { Environment } from "../hir/environment.ts";
import {
  IdBitSet,
  IdMap,
  idMapBlockIdBasicBlockAstAllocDefault_Default,
  idMapBlockIdUnitAstAllocDefault_Default,
  idMapEntriesValues_BlockIdBasicBlock,
} from "../hir/id-map.ts";
import {
  BasicBlock,
  type BlockId,
  BlockKind,
  GotoVariant,
  type HirFunction,
  type IdentifierId,
  Instruction,
  InstructionKind,
  InstructionValueKind,
  LValue,
  type Phi,
  type Place,
  type Terminal,
  TerminalKind,
  cloneTerminal,
  terminalEvaluationOrder,
  terminalLoc,
} from "../hir/index.ts";
import { operands } from "../hir/visitors.ts";
import { indexMapDefault, indexMapGet, indexMapGetMut, indexMapIntoIter, indexSetClear, newIndexSet } from "../index.ts";
import { mergeConsecutiveBlocks } from "./merge-consecutive-blocks.ts";

/**
 * Inline immediately invoked function expressions into the enclosing function's
 * control flow graph.
 */
export function inlineImmediatelyInvokedFunctionExpressions(func: Pinned<HirFunction>, env: Pinned<Environment>): void {
  // Track all function expressions that are assigned to a temporary
  const functions = pinned(IdMap.new<u32>());
  // Functions that are inlined (by identifier id of the callee)
  const inlinedFunctions = pinned(IdBitSet.default<IdentifierId>());
  // Iterate the *existing* blocks from the outer component to find IIFEs
  // and inline them. During iteration we will modify `func` (by inlining the CFG
  // of IIFEs) so we explicitly copy references to just the original
  // function's block IDs first. As blocks are split to make room for IIFE calls,
  // the split portions of the blocks will be added to this queue.
  const queue = pinned(vecOf(func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>().slice()));
  let queueIdx: usize = 0;
  outer: while (queueIdx < queue.length) {
    const blockId = queue.room[queueIdx];
    queueIdx++;
    const block = indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
      func.body.blocks,
      blockId,
      ownPosition,
      idMapEntriesValues_BlockIdBasicBlock,
    );
    if (block === null) {
      // Can't inline functions with params, or async/generator functions
      continue;
    }
    // We can't handle labels inside expressions yet, so we don't inline IIFEs
    // if they are in an expression block.
    if (!isStatementBlockKind(block.kind)) continue;
    const numInstructions = block.instructions.length;
    for (let ii = 0; ii < numInstructions; ii++) {
      const instrId = block.instructions.room[ii];
      const instr = func.instructions.room[instrId];
      const x = instr.value;
      if (x.kind === InstructionValueKind.FunctionExpression) {
        const loweredFunc = x.loweredFunc;
        const identifierId = instr.lvalue.identifier;
        if (env.identifiers.room[identifierId].name === null) functions.insert(identifierId, loweredFunc.func);
        continue;
      }
      if (x.kind === InstructionValueKind.CallExpression) {
        const callee = x.callee;
        if (x.args.length !== 0) continue;
        const calleeId = callee.identifier;
        const id = functions.get(calleeId);
        if (id === null) {
          // We don't support inlining when there are arguments
          // Not invoking a local function expression
          continue;
        }
        const innerFunc = env.functions.room[id];
        if (innerFunc.params.length !== 0 || innerFunc.isAsync || innerFunc.generator) continue;
        // We know this function is used for an IIFE and can prune it later
        inlinedFunctions.insert(calleeId);
        // Capture the lvalue from the call instruction
        const callLvalue = pinned(func.instructions.room[instrId].lvalue.clone());
        const blockTerminalId = terminalEvaluationOrder(
          indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
            func.body.blocks,
            blockId,
            ownPosition,
            idMapEntriesValues_BlockIdBasicBlock,
          )!.terminal,
        );
        const sourceLocation = terminalLoc(
          indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
            func.body.blocks,
            blockId,
            ownPosition,
            idMapEntriesValues_BlockIdBasicBlock,
          )!.terminal,
        );
        const blockKind = indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
          func.body.blocks,
          blockId,
          ownPosition,
          idMapEntriesValues_BlockIdBasicBlock,
        )!.kind;
        // Create a new block which will contain code following the IIFE call
        const continuationBlockId = env.nextBlockId();
        const instructions = indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
          func.body.blocks,
          blockId,
          ownPosition,
          idMapEntriesValues_BlockIdBasicBlock,
        )!.instructions;
        const continuationInstructions = pinned(astAllocVecFromSlice(subarray(instructions.room, ii + 1, instructions.length)));
        const continuationTerminal = cloneTerminal(
          indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
            func.body.blocks,
            blockId,
            ownPosition,
            idMapEntriesValues_BlockIdBasicBlock,
          )!.terminal,
        );
        const continuationBlock = pinned(
          new BasicBlock(
            blockKind,
            continuationBlockId,
            continuationInstructions.moved(),
            continuationTerminal,
            /* preds */ newIndexSet<IdMap<BlockId, true>>(idMapBlockIdUnitAstAllocDefault_Default),
            astAllocVec2<Pinned<Phi>>(),
          ),
        );
        func.body.blocks.insert(continuationBlockId, continuationBlock);
        // Trim the original block to contain instructions up to (but not including)
        // the IIFE
        indexMapGetMut(func.body.blocks, blockId)!.instructions.truncate(ii);
        const hasSingleReturn = hasSingleExitReturnTerminal(env.functions.room[id]);
        const innerEntry = env.functions.room[id].body.entry;
        if (hasSingleReturn) {
          // Single-return path: simple goto replacement
          const next: Terminal = {
            kind: TerminalKind.Goto,
            block: innerEntry,
            variant: GotoVariant.Break,
            id: blockTerminalId,
            loc: sourceLocation,
          };
          indexMapGetMut(func.body.blocks, blockId)!.terminal = next;
          // Take blocks and instructions from inner function
          const innerFunc = env.functions.room[id];
          const old = pinned(innerFunc.body.blocks.moved());
          innerFunc.body.blocks.become(indexMapDefault(idMapBlockIdBasicBlockAstAllocDefault_Default));
          const iterator = pinned(indexMapIntoIter<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(old));
          const innerBlocks = pinned(new Vec<[u32, Pinned<BasicBlock>]>());
          for (let next = iterator.next(); next !== null; next = iterator.next()) innerBlocks.push(next);
          const innerInstructions = pinned(vecOf(innerFunc.instructions.drainFrom(0).slice()));
          // Append inner instructions first, then remap block instruction IDs
          const instrOffset = func.instructions.length;
          func.instructions.add(innerInstructions.all());
          const basicBlocks = innerBlocks.all();
          for (const [, innerBlock] of basicBlocks) {
            // Remap instruction IDs in the block
            const all = innerBlock.instructions.all();
            for (let i = 0; i < all.length; i++) all[i] = (all[i] + instrOffset) >>> 0;
            indexSetClear(innerBlock.preds);
            const terminal = innerBlock.terminal;
            if (terminal.kind === TerminalKind.Return) {
              const { value, id: retId, loc: retLoc } = terminal;
              // Replace return with LoadLocal + goto
              const loadInstr = pinned(
                new Instruction(
                  /* id */ 0,
                  callLvalue.clone(),
                  { kind: InstructionValueKind.LoadLocal, place: pinned(value.clone()), loc: retLoc },
                  retLoc,
                  /* effects */ null,
                ),
              );
              const loadInstrId = func.instructions.length;
              func.instructions.push(loadInstr);
              innerBlock.instructions.push(loadInstrId);
              innerBlock.terminal = {
                kind: TerminalKind.Goto,
                block: continuationBlockId,
                variant: GotoVariant.Break,
                id: retId,
                loc: retLoc,
              } as Terminal;
            }
            func.body.blocks.insert(innerBlock.id, innerBlock);
          }
        } else {
          // Multi-return path: uses LabelTerminal
          const result = pinned(callLvalue.clone());
          // Set block terminal to Label
          const next: Terminal = {
            kind: TerminalKind.Label,
            block: innerEntry,
            fallthrough: continuationBlockId,
            id: 0,
            loc: sourceLocation,
          };
          indexMapGetMut(func.body.blocks, blockId)!.terminal = next;
          // Declare the IIFE temporary
          declareTemporary(env, func, blockId, result);
          // Promote the temporary with a name as we require this to persist
          const identifierId = result.identifier;
          if (env.identifiers.room[identifierId].name === null) env.promoteTemporary(identifierId);
          // Take blocks and instructions from inner function
          const innerFunc = env.functions.room[id];
          const old = pinned(innerFunc.body.blocks.moved());
          innerFunc.body.blocks.become(indexMapDefault(idMapBlockIdBasicBlockAstAllocDefault_Default));
          const iterator = pinned(indexMapIntoIter<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(old));
          const innerBlocks = pinned(new Vec<[u32, Pinned<BasicBlock>]>());
          for (let next = iterator.next(); next !== null; next = iterator.next()) innerBlocks.push(next);
          const innerInstructions = pinned(vecOf(innerFunc.instructions.drainFrom(0).slice()));
          // Append inner instructions first, then remap block instruction IDs
          const instrOffset = func.instructions.length;
          func.instructions.add(innerInstructions.all());
          const basicBlocks = innerBlocks.all();
          for (const [, innerBlock] of basicBlocks) {
            const all = innerBlock.instructions.all();
            for (let i = 0; i < all.length; i++) all[i] = (all[i] + instrOffset) >>> 0;
            indexSetClear(innerBlock.preds);
            // Rewrite return terminals to StoreLocal + goto
            if (innerBlock.terminal.kind === TerminalKind.Return)
              rewriteBlock(env, func.instructions, innerBlock, continuationBlockId, result);
            func.body.blocks.insert(innerBlock.id, innerBlock);
          }
        }
        // Ensure we visit the continuation block, since there may have been
        // sequential IIFEs that need to be visited.
        queue.push(continuationBlockId);
        continue outer;
      }
      if (!functions.isEmpty()) {
        // Any other use of a function expression means it isn't an IIFE
        const iterator = pinned(operands(instr.value, env.functions.all()));
        for (let operand = iterator.next(); operand !== null; operand = iterator.next()) {
          functions.swapRemoveIdentifierId(operand.identifier);
        }
      }
    }
  }
  if (!inlinedFunctions.isEmpty()) {
    // Remove instructions that define lambdas which we inlined
    for (const block of func.body.blocks.valuesMut<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>()) {
      block.instructions.retain(instrId => {
        const instr = func.instructions.room[instrId];
        return !inlinedFunctions.contains(instr.lvalue.identifier);
      });
    }
    // If terminals have changed then blocks may have become newly unreachable.
    // Re-run minification of the graph (incl reordering instruction ids).
    const result = caught((): Pinned<IdMap<BlockId, Pinned<BasicBlock>>> => reversePostorderBlocks(func.body), ThrownCompilerDiagnostic);
    if (result instanceof ThrownCompilerDiagnostic) {
      const invariant = result.error;
      env.recordDiagnostic(invariant);
      return;
    }
    markInstructionIds(func.body, func.instructions.all());
    markPredecessors(func.body);
    // There are no phis yet.
    const result2 = failureOf(() => mergeConsecutiveBlocks(func, env.functions.all()), ThrownCompilerDiagnostic);
    if (result2 instanceof ThrownCompilerDiagnostic) {
      const invariant = result2.error;
      env.recordDiagnostic(invariant);
    }
  }
}

/**
 * Returns true for "block" and "catch" block kinds which correspond to statements
 * in the source.
 */
function isStatementBlockKind(kind: BlockKind): boolean {
  "use inline";
  if (kind === BlockKind.Block || kind === BlockKind.Catch) return true;
  return false;
}

/** Returns true if the function has a single exit terminal (throw/return) which is a return. */
function hasSingleExitReturnTerminal(func: Pinned<HirFunction>): boolean {
  let hasReturn: boolean = false;
  let exitCount: i32 = 0;
  for (const block of func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>()) {
    const terminal = block.terminal;
    if (terminal.kind === TerminalKind.Return) {
      hasReturn = true;
      exitCount = (exitCount + 1) | 0;
    } else if (terminal.kind === TerminalKind.Throw) {
      exitCount = (exitCount + 1) | 0;
    }
  }
  return exitCount === 1 && hasReturn;
}

/**
 * Rewrites the block so that all `return` terminals are replaced:
 * * Add a StoreLocal <return_value> = <terminal.value>
 * * Replace the terminal with a Goto to <return_target>
 */
function rewriteBlock(
  env: Pinned<Environment>,
  instructions: Pinned<Vec<Pinned<Instruction>>>,
  block: Pinned<BasicBlock>,
  returnTarget: BlockId,
  returnValue: Pinned<Place>,
): void {
  const terminal = block.terminal;
  if (terminal.kind === TerminalKind.Return) {
    const { value, loc: retLoc } = terminal;
    const storeLvalue = pinned(createTemporaryPlace(env, retLoc));
    const storeInstr = pinned(
      new Instruction(
        /* id */ 0,
        storeLvalue.moved(),
        {
          kind: InstructionValueKind.StoreLocal,
          lvalue: new LValue(returnValue.clone(), InstructionKind.Reassign),
          value: pinned(value.clone()),
          typeAnnotation: null,
          loc: retLoc,
        },
        retLoc,
        /* effects */ null,
      ),
    );
    const storeInstrId = instructions.length;
    instructions.push(storeInstr);
    block.instructions.push(storeInstrId);
    block.terminal = { kind: TerminalKind.Goto, block: returnTarget, variant: GotoVariant.Break, id: 0, loc: retLoc } as Terminal;
  }
}

/** Emits a DeclareLocal instruction for the result temporary. */
function declareTemporary(env: Pinned<Environment>, func: Pinned<HirFunction>, blockId: BlockId, result: Pinned<Place>): void {
  const declareLvalue = pinned(createTemporaryPlace(env, result.loc));
  const declareInstr = pinned(
    new Instruction(
      /* id */ 0,
      declareLvalue.moved(),
      { kind: InstructionValueKind.DeclareLocal, lvalue: new LValue(result.clone(), InstructionKind.Let), loc: result.loc },
      /* loc */ GENERATED_SOURCE,
      /* effects */ null,
    ),
  );
  const instrId = func.instructions.length;
  func.instructions.push(declareInstr);
  indexMapGetMut(func.body.blocks, blockId)!.instructions.push(instrId);
}

// From src/react_compiler/optimization/inline_iifes.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
