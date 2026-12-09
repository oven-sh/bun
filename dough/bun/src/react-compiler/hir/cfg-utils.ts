"use on demand";
"use among threads";
import { Ref } from "../../../rust/core.ts";
import { Vec, pinned, roomy } from "../../../rust/vec.ts";
import { astAllocVec, astAllocVec2 } from "../../bun-alloc/index.ts";
import { ownPosition } from "../../common/traits.ts";
import { CompilerDiagnostic, type SourceLocation, ThrownCompilerDiagnostic, coldInvariant } from "../diagnostics/index.ts";
import type { Environment } from "./environment.ts";
import {
  IdBitSet,
  type IdMap,
  idMapBlockIdBasicBlockAstAllocDefault_Default,
  idMapBlockIdUnitAstAllocDefault_Default,
  idMapEntriesInsert_BlockIdUnit,
  idMapEntriesValues_BlockIdBasicBlock,
} from "./id-map.ts";
import {
  BasicBlock,
  type BlockId,
  Effect,
  GotoVariant,
  type HIR,
  type Instruction,
  type InstructionId,
  type Phi,
  Place,
  type Terminal,
  TerminalKind,
  terminalEvaluationOrder,
  terminalLoc,
  terminalSetEvaluationOrder,
  withUpdateOfTerminal,
} from "./index.ts";
import { eachTerminalSuccessor, terminalFallthrough } from "./visitors.ts";
import {
  indexMapContainsKey,
  indexMapDefault,
  indexMapGet,
  indexMapGetMut,
  indexMapLen,
  indexSetClear,
  indexSetContains,
  indexSetDefault,
  indexSetInsert,
  indexSetIsEmpty,
  indexSetLen,
  indexSetShiftRemove,
  newIndexSet,
} from "../index.ts";

/** The blocks that are visited from the entry, in postorder. */
class Postorder implements Value {
  constructor(
    readonly blocks: Pinned<Vec<BlockId>>,
    /** Reached through successors. */
    readonly used: Pinned<IdBitSet<BlockId>>,
    /** The fallthrough of a block that is. */
    readonly usedFallthroughs: Pinned<IdBitSet<BlockId>>,
  ) {}
}

/**
 * Visits successors in reverse order so that when the postorder list is
 * reversed, sibling edges appear in program order.
 */
function cfgUtilsPostorder(hir: Pinned<HIR>): Postorder {
  const visited = pinned(IdBitSet.new<BlockId>());
  const used = pinned(IdBitSet.new<BlockId>());
  const usedFallthroughs = pinned(IdBitSet.new<BlockId>());
  const postorder = pinned(roomy<u32>(indexMapLen<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>(hir.blocks)));
  const stack = pinned(roomy<Step>(32));
  stack.push({ kind: StepKind.Enter, first: hir.entry, second: true });
  while (stack.length > 0) {
    const step = stack.pop();
    if (step.kind !== StepKind.Enter) {
      const blockId = step.value;
      postorder.push(blockId);
      continue;
    }
    const { first: blockId2, second: isUsed2 } = step;
    const wasUsed = used.contains(blockId2);
    const wasVisited = !visited.insert(blockId2);
    if (isUsed2) used.insert(blockId2);
    if (wasVisited && (wasUsed || !isUsed2)) continue;
    if (!wasVisited) stack.push({ kind: StepKind.Exit, value: blockId2 });
    const block = indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
      hir.blocks,
      blockId2,
      ownPosition,
      idMapEntriesValues_BlockIdBasicBlock,
    );
    if (block === null) {
      throw new ThrownCompilerDiagnostic(
        CompilerDiagnostic.from(coldInvariant("[HIRBuilder] Unexpected null block", `expected block bb${blockId2} to exist`, null)),
      );
    }
    // Visit successors in reverse order so that when we reverse the
    // postorder list, sibling edges come out in program order.
    for (const successor of eachTerminalSuccessor(block.terminal).all()) {
      stack.push({ kind: StepKind.Enter, first: successor, second: isUsed2 });
    }
    // Visit fallthrough first (marking as not-yet-used) to ensure its
    // block ID is emitted in the correct position.
    const ft = terminalFallthrough(block.terminal);
    if (ft !== null) {
      if (isUsed2) usedFallthroughs.insert(ft);
      stack.push({ kind: StepKind.Enter, first: ft, second: false });
    }
  }
  return new Postorder(postorder, used, usedFallthroughs);
}

const enum StepKind {
  Enter,
  Exit,
}
type Step =
  | { readonly kind: StepKind.Enter; readonly first: BlockId; readonly second: boolean }
  | { readonly kind: StepKind.Exit; readonly value: BlockId };

/** What becomes of a block that is only reachable as a fallthrough. */
function unreachableBlock(block: Pinned<BasicBlock>, preds: Pinned<IdMap<BlockId, true>>): BasicBlock {
  const sourceLocation = terminalLoc(block.terminal);
  return new BasicBlock(
    block.kind,
    block.id,
    /* instructions */ astAllocVec<InstructionId>(),
    { kind: TerminalKind.Unreachable, id: terminalEvaluationOrder(block.terminal), loc: sourceLocation ?? null },
    preds.moved(),
    astAllocVec2<Pinned<Phi>>(),
  );
}

/**
 * Puts the blocks reachable from the entry into reverse postorder.
 *
 * Blocks not reachable through successors are removed. Blocks that are
 * only reachable as fallthroughs (not through real successor edges) are
 * replaced with empty blocks that have an Unreachable terminal.
 *
 * Returns the blocks as they were ordered, those that are removed as they were.
 * Nothing is changed if it fails.
 */
export function reversePostorderBlocks(hir: Pinned<HIR>): IdMap<BlockId, Pinned<BasicBlock>> {
  const order = cfgUtilsPostorder(hir);
  const old = pinned(hir.blocks.moved());
  hir.blocks.become(indexMapDefault(idMapBlockIdBasicBlockAstAllocDefault_Default));
  const all = order.blocks.all();
  for (let i = all.length - 1; i >= 0; i--) {
    const blockId = all[i];
    // otherwise this block is unreachable and is dropped
    const block = indexMapGetMut(old, blockId)!;
    if (order.used.contains(blockId)) {
      const old = pinned(unreachableBlock(block, newIndexSet<IdMap<BlockId, true>>(idMapBlockIdUnitAstAllocDefault_Default)));
      block.swapWith(old);
      hir.blocks.insert(blockId, old);
    } else if (order.usedFallthroughs.contains(blockId)) {
      const preds = pinned(block.preds.moved());
      block.preds.become(indexSetDefault());
      hir.blocks.insert(blockId, unreachableBlock(block, preds));
    }
  }
  return old.moved();
}

/**
 * For each block with a `For` terminal whose update block is not in the
 * blocks map, set update to None.
 */
export function removeUnreachableForUpdates(hir: Pinned<HIR>): void {
  const all = hir.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = hir.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  const withoutUpdate = pinned(new Vec<u32>(64));
  for (let i = 0; i < count; i++) {
    const blockId = all[i];
    const block = entriesValues[i];
    const terminal = block.terminal;
    const blockId2 =
      terminal.kind === TerminalKind.For &&
      terminal.update !== null &&
      !indexMapContainsKey<BlockId, IdMap<BlockId, Pinned<BasicBlock>>>(hir.blocks, terminal.update, ownPosition)
        ? blockId
        : null;
    if (blockId2 === null) continue;
    withoutUpdate.push(blockId2);
  }
  for (const blockId of withoutUpdate.all()) {
    const it = indexMapGetMut(hir.blocks, blockId);
    const x = it !== null ? it.terminal : null;
    if (x !== null && x.kind === TerminalKind.For) {
      let update = x.update;
      update = null;
      it!.terminal = withUpdateOfTerminal(it!.terminal, update);
    }
  }
}

/**
 * For each block with a `DoWhile` terminal whose test block is not in
 * the blocks map, replace the terminal with a Goto to the loop block.
 */
export function removeDeadDoWhileStatements(hir: Pinned<HIR>): void {
  const all = hir.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = hir.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  const dead = pinned(new Vec<u32>(64));
  for (let i = 0; i < count; i++) {
    const blockId = all[i];
    const block = entriesValues[i];
    const terminal = block.terminal;
    const blockId2 =
      terminal.kind === TerminalKind.DoWhile &&
      !indexMapContainsKey<BlockId, IdMap<BlockId, Pinned<BasicBlock>>>(hir.blocks, terminal.test, ownPosition)
        ? blockId
        : null;
    if (blockId2 === null) continue;
    dead.push(blockId2);
  }
  for (const blockId of dead.all()) {
    const block = indexMapGetMut(hir.blocks, blockId);
    if (block === null) continue;
    const terminal = block.terminal;
    if (terminal.kind === TerminalKind.DoWhile) {
      block.terminal = {
        kind: TerminalKind.Goto,
        block: terminal.loopBlock,
        variant: GotoVariant.Break,
        id: terminal.id,
        loc: terminal.loc,
      } as Terminal;
    }
  }
}

/**
 * For each block with a `Try` terminal whose handler block is not in
 * the blocks map, replace the terminal with a Goto to the try block.
 *
 * Also cleans up the fallthrough block's predecessors if the handler
 * was the only path to it.
 */
export function removeUnnecessaryTryCatch(hir: Pinned<HIR>): void {
  // Collect the blocks that need replacement and their associated data
  const all = hir.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = hir.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  const replacements = pinned(new Vec<[u32, u32, u32, u32, SourceLocation | null]>());
  for (let i = 0; i < count; i++) {
    const f = ([blockId, block]: [BlockId, Pinned<BasicBlock>]): [BlockId, BlockId, BlockId, BlockId, SourceLocation | null] | null => {
      const terminal = block.terminal;
      if (terminal.kind === TerminalKind.Try) {
        const { block: tryBlock, handler, fallthrough, loc } = terminal;
        if (!indexMapContainsKey<BlockId, IdMap<BlockId, Pinned<BasicBlock>>>(hir.blocks, handler, ownPosition))
          return [blockId, tryBlock, handler, fallthrough, loc];
      }
      return null;
    };
    const blockId = f([all[i], entriesValues[i]]);
    if (blockId === null) continue;
    replacements.push(blockId);
  }
  const sourceLocations = replacements.all();
  for (const [blockId, tryBlock, handlerId, fallthroughId, loc] of sourceLocations) {
    // Replace the terminal
    const block = indexMapGetMut(hir.blocks, blockId);
    if (block !== null) block.terminal = { kind: TerminalKind.Goto, block: tryBlock, variant: GotoVariant.Break, id: 0, loc } as Terminal;
    // Clean up fallthrough predecessor info
    const fallthrough = indexMapGetMut(hir.blocks, fallthroughId);
    if (fallthrough !== null) {
      if (
        indexSetLen(fallthrough.preds) === 1 &&
        indexSetContains<BlockId, IdMap<BlockId, true>>(fallthrough.preds, handlerId, ownPosition)
      ) {
        // The handler was the only predecessor: remove the fallthrough block
        hir.blocks.shiftRemove(fallthroughId);
      } else {
        indexSetShiftRemove(fallthrough.preds, handlerId);
      }
    }
  }
}

/** Sequentially number all instructions and terminals starting from 1. */
export function markInstructionIds(hir: Pinned<HIR>, instructions: Lasting<Pinned<Instruction>[]>): void {
  let order: u32 = 0;
  for (const block of hir.blocks.valuesMut<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>()) {
    for (const instrId of block.instructions.all()) {
      order = (order + 1) >>> 0;
      instructions[instrId].id = order;
    }
    order = (order + 1) >>> 0;
    const ref = new Ref<Terminal>(block.terminal);
    terminalSetEvaluationOrder(ref, order);
    block.terminal = ref.value;
  }
}

/**
 * DFS from entry, for each successor add the predecessor's id to
 * the successor's preds set.
 *
 * Note: This only visits direct successors (via `eachTerminalSuccessor`),
 * not fallthrough blocks. Fallthrough blocks are reached indirectly via
 * Goto terminals from within branching blocks, matching the TypeScript
 * `markPredecessors` behavior.
 */
export function markPredecessors(hir: Pinned<HIR>): void {
  // Clear all preds first
  for (const block of hir.blocks.valuesMut<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>()) indexSetClear(block.preds);
  const stack = pinned(roomy<[u32, u32 | null]>(32));
  stack.push([hir.entry, null]);
  while (stack.length > 0) {
    const [blockId, prevBlockId] = stack.pop();
    const block = indexMapGetMut(hir.blocks, blockId);
    if (block === null) continue;
    if (prevBlockId !== null) {
      // Each visit but the first of the entry leaves a predecessor.
      const wasVisited = blockId === hir.entry || !indexSetIsEmpty(block.preds);
      indexSetInsert<BlockId, IdMap<BlockId, true>>(block.preds, prevBlockId, idMapEntriesInsert_BlockIdUnit);
      if (wasVisited) continue;
    }
    const successors = pinned(eachTerminalSuccessor(block.terminal));
    const all = successors.all();
    for (let i = all.length - 1; i >= 0; i--) {
      const successor = all[i];
      stack.push([successor, blockId]);
    }
  }
}

/** Create a temporary Place with a fresh identifier allocated in the arena. */
export function createTemporaryPlace(env: Pinned<Environment>, loc: SourceLocation | null): Place {
  "use inline";
  const id = env.nextIdentifierId();
  // Update the loc on the allocated identifier
  env.identifiers.room[id].loc = loc;
  return new Place(/* identifier */ id, Effect.Unknown, /* reactive */ false, /* loc */ null);
}
