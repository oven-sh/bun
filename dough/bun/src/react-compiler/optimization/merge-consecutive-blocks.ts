"use on demand";
"use among threads";
import { Ref, unreachable } from "../../../rust/core.ts";
import { anyFrom } from "../../../rust/lists.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { subarray } from "dough";
import { astAllocVec } from "../../bun-alloc/index.ts";
import { ownEntriesRetain, ownPosition } from "../../common/traits.ts";
import { CompilerDiagnostic, GENERATED_SOURCE, ThrownCompilerDiagnostic, coldInvariant } from "../diagnostics/index.ts";
import { markPredecessors } from "../hir/cfg-utils.ts";
import { IdBitSet, IdMap, idMapEntriesValues_BlockIdBasicBlock, idMapInsert_BlockIdHirPlace } from "../hir/id-map.ts";
import {
  type AliasingEffect,
  AliasingEffectKind,
  type BasicBlock,
  type BlockId,
  BlockKind,
  Effect,
  type FunctionId,
  type HirFunction,
  Instruction,
  type InstructionValue,
  InstructionValueKind,
  Place,
  type Terminal,
  TerminalKind,
  cloneTerminal,
  terminalEvaluationOrder,
} from "../hir/index.ts";
import { mapTerminalSuccessors, terminalFallthrough } from "../hir/visitors.ts";
import { indexMapGet, indexMapGetMut, indexMapLen, indexMapRetain, indexSetLen } from "../index.ts";
import { nestedTooDeeply, threadHasStack } from "../lowering/index.ts";

/** Merge consecutive blocks in the function's CFG, including inner functions. */
export function mergeConsecutiveBlocks(func: Pinned<HirFunction>, functions: Lasting<Pinned<HirFunction>[]>): void {
  const innerFunctions = pinned(new Vec<u32>());
  const hasStack = collectInnerFunctions(func, functions, innerFunctions);
  for (const funcId of innerFunctions.all()) mergeBlocks(functions[funcId]);
  if (!hasStack) throw new ThrownCompilerDiagnostic(nestedTooDeeply());
  mergeBlocks(func);
}

/**
 * The functions inside `func`, each after those inside it: the order in which their blocks are merged.
 * Stops, and returns false, where there is not the stack to go deeper: nothing is merged from there on.
 */
function collectInnerFunctions(
  func: Pinned<HirFunction>,
  functions: Lasting<Pinned<HirFunction>[]>,
  innerFunctions: Pinned<Vec<FunctionId>>,
): boolean {
  if (!threadHasStack()) return false;
  for (const block of func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>()) {
    for (const instrId of block.instructions.all()) {
      const x = func.instructions.room[instrId].value;
      if (x.kind === InstructionValueKind.FunctionExpression || x.kind === InstructionValueKind.ObjectMethod) {
        const loweredFunc = x.loweredFunc;
        const inner = functions[loweredFunc.func];
        if (!collectInnerFunctions(inner, functions, innerFunctions)) return false;
        innerFunctions.push(loweredFunc.func);
      }
    }
  }
  return true;
}

function mergeBlocks(func: Pinned<HirFunction>): void {
  // Build fallthrough set
  const fallthroughBlocks = pinned(IdBitSet.default<BlockId>());
  for (const block of func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>()) {
    const ft = terminalFallthrough(block.terminal);
    if (ft !== null) fallthroughBlocks.insert(ft);
  }
  const merged = pinned(MergedBlocks.new());
  // The first merge is of a block that can be merged as things are.
  const keys = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(keys.length, entriesValues.length);
  if (!anyFrom(0, count, i => mergeablePred(func, keys[i], entriesValues[i], fallthroughBlocks, merged) !== null)) {
    markPredecessors(func.body);
    return;
  }
  // Collect block IDs for iteration (since we modify during iteration)
  const blockIds = pinned(vecOf(func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>().slice()));
  for (const blockId of blockIds.all()) {
    const block = indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
      func.body.blocks,
      blockId,
      ownPosition,
      idMapEntriesValues_BlockIdBasicBlock,
    )!;
    const predId = mergeablePred(func, blockId, block, fallthroughBlocks, merged);
    if (predId === null) continue;
    // Get evaluation order from predecessor's terminal (for phi instructions)
    const evalOrder = terminalEvaluationOrder(
      indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
        func.body.blocks,
        predId,
        ownPosition,
        idMapEntriesValues_BlockIdBasicBlock,
      )!.terminal,
    );
    // Collect phi data from the block being merged
    const phis = pinned(roomy<[u32, Pinned<Place>]>(block.phis.length));
    for (const phi of block.phis.all()) {
      let operands = phi.operands.entriesValues<Pinned<Place>, Records<Place>, Place>();
      const left = operands;
      if (left.length > 0) operands = subarray(left, 1);
      const operand = left.length > 0 ? left[0] : null;
      const left2 = operands;
      if (left2.length > 0) operands = subarray(left2, 1);
      if (!(operand !== null && left2.length === 0)) {
        throw new ThrownCompilerDiagnostic(
          CompilerDiagnostic.from(
            coldInvariant(
              "Found a block with a single predecessor but where a phi has multiple operands",
              `${indexMapLen<Pinned<Place>, Records<Place>, Place>(phi.operands)} operands in bb${blockId}`,
              null,
            ),
          ),
        );
      }
      phis.push([phi.place.identifier, operand.clone()]);
    }
    const blockInstrIds = pinned(block.instructions.clone());
    const blockTerminal = cloneTerminal(block.terminal);
    // Create phi instructions and add to instruction table
    const newInstrIds = pinned(new Vec<u32>());
    const places = phis.all();
    for (const [identifier, operand] of places) {
      const lvalue = pinned(new Place(identifier, Effect.ConditionallyMutate, /* reactive */ false, /* loc */ GENERATED_SOURCE));
      const x = pinned(lvalue.clone());
      const instructionValue: InstructionValue = {
        kind: InstructionValueKind.LoadLocal,
        place: pinned(operand.clone()),
        loc: GENERATED_SOURCE,
      };
      const v = pinned(astAllocVec<AliasingEffect>());
      v.push({ kind: AliasingEffectKind.Alias, from: operand, into: lvalue });
      const instr = pinned(
        new Instruction(/* id */ evalOrder, /* lvalue */ x.moved(), instructionValue, /* loc */ GENERATED_SOURCE, /* effects */ v),
      );
      const instrId = func.instructions.length;
      func.instructions.push(instr);
      newInstrIds.push(instrId);
    }
    // Apply merge to predecessor
    const pred = indexMapGetMut(func.body.blocks, predId)!;
    pred.instructions.add(newInstrIds.all());
    pred.instructions.add(blockInstrIds.all());
    pred.terminal = blockTerminal;
    merged.merge(blockId, predId);
  }
  indexMapRetain(
    func.body.blocks,
    (blockId: BlockId, given: Pinned<BasicBlock>): boolean => !merged.map.containsKey(blockId),
    ownEntriesRetain,
  );
  // Update phi operands for merged blocks
  for (const block of func.body.blocks.valuesMut<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>()) {
    for (const phi of block.phis.all()) {
      const keys = phi.operands.keys<Pinned<Place>, Records<Place>, Place>();
      const entriesValues = phi.operands.entriesValues<Pinned<Place>, Records<Place>, Place>();
      const count = Math.min(keys.length, entriesValues.length);
      const updates = pinned(new Vec<[u32, u32, Pinned<Place>]>());
      for (let i = 0; i < count; i++) {
        const predId = keys[i];
        const mapped = merged.get(predId);
        const blockId: [BlockId, BlockId, Pinned<Place>] | null = mapped !== predId ? [predId, mapped, entriesValues[i].clone()] : null;
        if (blockId === null) continue;
        updates.push(blockId);
      }
      const places = updates.all();
      for (const [oldId, newId, operand] of places) {
        phi.operands.shiftRemove_2(oldId);
        idMapInsert_BlockIdHirPlace(phi.operands, newId, operand);
      }
    }
  }
  markPredecessors(func.body);
  // Update terminal successors (including fallthroughs) for merged blocks
  for (const block of func.body.blocks.valuesMut<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>()) {
    const ref = new Ref<Terminal>(block.terminal);
    mapTerminalSuccessors(ref, blockId => merged.get(blockId));
    block.terminal = ref.value;
  }
}

/** The block that `block` can be merged into. */
function mergeablePred(
  func: Pinned<HirFunction>,
  blockId: BlockId,
  block: Pinned<BasicBlock>,
  fallthroughBlocks: Pinned<IdBitSet<BlockId>>,
  merged: Pinned<MergedBlocks>,
): BlockId | null {
  if (indexSetLen(block.preds) !== 1 || block.kind !== BlockKind.Block || fallthroughBlocks.contains(blockId)) return null;
  const keys = block.preds.keys<true, Vec<true>, true>();
  if (0 >= keys.length) unreachable();
  const originalPredId = keys[0];
  const predId = merged.get(originalPredId);
  // Check predecessor exists and ends in goto with block kind
  const p = indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
    func.body.blocks,
    predId,
    ownPosition,
    idMapEntriesValues_BlockIdBasicBlock,
  );
  return p !== null && p.terminal.kind === TerminalKind.Goto && p.kind === BlockKind.Block ? predId : null;
}

/** Tracks which blocks have been merged and into which target. */
class MergedBlocks implements Value {
  constructor(readonly map: Inline<Pinned<IdMap<BlockId, BlockId>>>) {}

  static new(): MergedBlocks {
    return new MergedBlocks(IdMap.new());
  }

  /** Record that `block` was merged into `into`. */
  merge(this: Pinned<MergedBlocks>, block: BlockId, into: BlockId): void {
    const target = this.get(into);
    this.map.insert(block, target);
  }

  /**
   * Get the id of the block that `block` has been merged into.
   * Transitive: if A merged into B which merged into C, get(A) returns C.
   */
  get(this: Pinned<MergedBlocks>, block: BlockId): BlockId {
    let current: BlockId = block;
    for (;;) {
      const target = this.map.get(current);
      if (target === null) break;
      current = target;
    }
    return current;
  }
}

// From src/react_compiler/optimization/merge_consecutive_blocks.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
