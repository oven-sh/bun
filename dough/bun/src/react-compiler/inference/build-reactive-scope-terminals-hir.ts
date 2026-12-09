"use on demand";
"use among threads";
import { orderOf } from "../../../rust/core.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned, reversePart } from "../../../rust/vec.ts";
import { subarray } from "dough";
import { astAllocTake2, astAllocVec2, astAllocVecFromSlice } from "../../bun-alloc/index.ts";
import { mergeSortSliceBy } from "../../collections/index-sort.ts";
import { ownPosition } from "../../common/traits.ts";
import { CompilerDiagnostic, ThrownCompilerDiagnostic, ThrownCompilerError, coldInvariant, invariant } from "../diagnostics/index.ts";
import { markInstructionIds, markPredecessors, reversePostorderBlocks } from "../hir/cfg-utils.ts";
import type { Environment } from "../hir/environment.ts";
import {
  IdBitSet,
  IdMap,
  idMapBlockIdBasicBlockAstAllocDefault_Default,
  idMapEntriesValues_BlockIdBasicBlock,
  idMapInsert_BlockIdHirPlace,
} from "../hir/id-map.ts";
import {
  BasicBlock,
  type BlockId,
  type EvaluationOrder,
  GotoVariant,
  type HirFunction,
  type Phi,
  type Place,
  type ScopeId,
  type Terminal,
  TerminalKind,
  evaluationOrderCmp,
  terminalEvaluationOrder,
} from "../hir/index.ts";
import { lvalues, operands, terminalOperands } from "../hir/visitors.ts";
import { indexMapDefault, indexMapGet, indexMapIntoIter, indexSetDefault, indexSetFrom, newIndexMap } from "../index.ts";

/**
 * Collect all unique scopes from places in the function that have non-empty ranges,
 * each where it is met first: the order of the TS `Set`.
 * Corresponds to TS `getScopes(fn)`.
 */
function getScopes(func: Pinned<HirFunction>, env: Pinned<Environment>): Vec<ScopeId> {
  const scopeIds = pinned(new Vec<u32>());
  const seen = pinned(IdBitSet.new<ScopeId>());
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      const iterator = pinned(lvalues(instr));
      for (let place = iterator.next(); place !== null; place = iterator.next()) {
        const scopeId = env.identifiers.room[place.identifier].scope;
        if (scopeId !== null) {
          const range = env.scopes.room[scopeId].range;
          if (range.start !== range.end && seen.insert(scopeId)) scopeIds.push(scopeId);
        }
      }
      const iterator2 = pinned(operands(instr.value, env.functions.all()));
      for (let place = iterator2.next(); place !== null; place = iterator2.next()) {
        const scopeId = env.identifiers.room[place.identifier].scope;
        if (scopeId !== null) {
          const range = env.scopes.room[scopeId].range;
          if (range.start !== range.end && seen.insert(scopeId)) scopeIds.push(scopeId);
        }
      }
    }
    const iterator = pinned(terminalOperands(block.terminal));
    for (let place = iterator.next(); place !== null; place = iterator.next()) {
      const scopeId = env.identifiers.room[place.identifier].scope;
      if (scopeId !== null) {
        const range = env.scopes.room[scopeId].range;
        if (range.start !== range.end && seen.insert(scopeId)) scopeIds.push(scopeId);
      }
    }
  }
  return scopeIds.moved();
}

const enum TerminalRewriteInfoKind {
  StartScope,
  EndScope,
}
type TerminalRewriteInfo =
  | {
      readonly kind: TerminalRewriteInfoKind.StartScope;
      readonly blockId: BlockId;
      readonly fallthroughId: BlockId;
      readonly instrId: EvaluationOrder;
      readonly scopeId: ScopeId;
    }
  | { readonly kind: TerminalRewriteInfoKind.EndScope; readonly instrId: EvaluationOrder; readonly fallthroughId: BlockId };

function terminalRewriteInfoInstrId(self: TerminalRewriteInfo): EvaluationOrder {
  "use inline";
  if (self.kind === TerminalRewriteInfoKind.StartScope) return self.instrId;
  return self.instrId;
}

/** Collect all scope rewrites by traversing scopes in pre-order. */
function collectScopeRewrites(func: Pinned<HirFunction>, env: Pinned<Environment>): Vec<TerminalRewriteInfo> {
  const scopeIds = pinned(getScopes(func, env));
  // Sort: ascending by start, descending by end for ties. Scopes with one range stay as
  // they were met, as `Array.prototype.sort` leaves them.
  mergeSortSliceBy<ScopeId>(scopeIds.all(), (a, b) => {
    const aRange = env.scopes.room[a].range;
    const bRange = env.scopes.room[b].range;
    const startDiff = orderOf(aRange.start, bRange.start);
    if (startDiff !== 0) return startDiff;
    return orderOf(bRange.end, aRange.end);
  });
  const rewrites = pinned(new Vec<TerminalRewriteInfo>());
  const fallthroughs = pinned(IdMap.new<u32>());
  const activeItems = pinned(new Vec<u32>());
  const end = scopeIds.length;
  for (let i = 0; i < end; i++) {
    const curr = scopeIds.room[i];
    const currStart = env.scopes.room[curr].range.start;
    const currEnd = env.scopes.room[curr].range.end;
    // Pop active items that are disjoint with current
    let j: usize = activeItems.length;
    while (j > 0) {
      j--;
      const maybeParent = activeItems.room[j];
      const parentEnd = env.scopes.room[maybeParent].range.end;
      const disjoint = evaluationOrderCmp(currStart, parentEnd) >= 0;
      const nested = evaluationOrderCmp(currEnd, parentEnd) <= 0;
      invariant(disjoint || nested, "Invalid nesting in program blocks or scopes");
      if (disjoint) {
        // Exit this scope
        let fallthroughId: BlockId;
        try {
          const blockId = fallthroughs.get(maybeParent);
          if (blockId === null) throw new ThrownCompilerError(coldInvariant("Expected scope to exist", null, null));
          fallthroughId = blockId;
        } catch (e) {
          if (!(e instanceof ThrownCompilerError)) throw e;
          throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
        }
        const endInstrId = env.scopes.room[maybeParent].range.end;
        rewrites.push({ kind: TerminalRewriteInfoKind.EndScope, instrId: endInstrId, fallthroughId });
        activeItems.truncate(j);
      } else {
        break;
      }
    }
    // Enter scope
    const blockId = env.nextBlockId();
    const fallthroughId = env.nextBlockId();
    const startInstrId = env.scopes.room[curr].range.start;
    rewrites.push({ kind: TerminalRewriteInfoKind.StartScope, blockId, fallthroughId, instrId: startInstrId, scopeId: curr });
    fallthroughs.insert(curr, fallthroughId);
    activeItems.push(curr);
  }
  // Exit remaining active items
  while (activeItems.length > 0) {
    const curr = activeItems.pop();
    let fallthroughId: BlockId;
    try {
      const blockId = fallthroughs.get(curr);
      if (blockId === null) throw new ThrownCompilerError(coldInvariant("Expected scope to exist", null, null));
      fallthroughId = blockId;
    } catch (e) {
      if (!(e instanceof ThrownCompilerError)) throw e;
      throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
    }
    const endInstrId = env.scopes.room[curr].range.end;
    rewrites.push({ kind: TerminalRewriteInfoKind.EndScope, instrId: endInstrId, fallthroughId });
  }
  return rewrites.moved();
}

class RewriteContext implements Value {
  constructor(
    public nextBlockId: BlockId,
    /** `null`: those of the source block. */
    public nextPred: BlockId | null,
    public instrSliceIdx: usize,
    readonly rewrites: Inline<Pinned<Vec<Pinned<BasicBlock>>>>,
  ) {}
}

function handleRewrite(
  terminalInfo: TerminalRewriteInfo,
  idx: usize,
  sourceBlock: Pinned<BasicBlock>,
  context: Pinned<RewriteContext>,
): void {
  let terminal: Terminal;
  if (terminalInfo.kind === TerminalRewriteInfoKind.StartScope) {
    const { blockId, fallthroughId, instrId } = terminalInfo;
    terminal = {
      kind: TerminalKind.Scope,
      fallthrough: fallthroughId,
      block: blockId,
      scope: terminalInfo.scopeId,
      id: instrId,
      loc: null,
    };
  } else {
    const instrId = terminalInfo.instrId;
    terminal = { kind: TerminalKind.Goto, block: terminalInfo.fallthroughId, variant: GotoVariant.Break, id: instrId, loc: null };
  }
  const { nextBlockId: currBlockId, nextPred: pred } = context;
  let preds: Pinned<IdMap<BlockId, true>>;
  if (pred !== null) {
    preds = indexSetFrom([pred]);
  } else {
    const old = pinned(sourceBlock.preds.moved());
    sourceBlock.preds.become(indexSetDefault());
    preds = old;
  }
  // Only the first rewrite should reuse source block phis
  const kind = sourceBlock.kind;
  const instructions = pinned(astAllocVecFromSlice(subarray(sourceBlock.instructions.room, context.instrSliceIdx, idx)));
  const phis = pinned(astAllocTake2<Pinned<Phi>>(sourceBlock.phis));
  context.rewrites.push(new BasicBlock(kind, currBlockId, instructions.moved(), terminal, preds.moved(), phis.moved()));
  context.nextPred = currBlockId;
  const nextBlockId = terminalInfo.kind === TerminalRewriteInfoKind.StartScope ? terminalInfo.blockId : terminalInfo.fallthroughId;
  context.nextBlockId = nextBlockId;
  context.instrSliceIdx = idx;
}

/**
 * Builds reactive scope terminals in the HIR.
 *
 * This pass assumes that all program blocks are properly nested with respect
 * to fallthroughs. Given a function whose reactive scope ranges have been
 * correctly aligned and merged, this pass rewrites blocks to introduce
 * ReactiveScopeTerminals and their fallthrough blocks.
 */
export function buildReactiveScopeTerminalsHir(func: Pinned<HirFunction>, env: Pinned<Environment>): void {
  // Step 1: Collect rewrites
  const queuedRewrites = pinned(collectScopeRewrites(func, env));
  // Step 2: Apply rewrites by splitting blocks
  const rewrittenFinalBlocks = pinned(IdMap.new<u32>());
  const nextBlocks = pinned(newIndexMap(idMapBlockIdBasicBlockAstAllocDefault_Default));
  // Reverse so we can pop from the end while traversing in ascending order
  reversePart(queuedRewrites.room, 0, queuedRewrites.length);
  const old = pinned(func.body.blocks.moved());
  func.body.blocks.become(indexMapDefault(idMapBlockIdBasicBlockAstAllocDefault_Default));
  const iterator = pinned(indexMapIntoIter<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(old));
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    const block = next[1];
    const context = pinned(
      new RewriteContext(block.id, /* nextPred */ null, /* instrSliceIdx */ 0, /* rewrites */ new Vec<Pinned<BasicBlock>>()),
    );
    // Handle queued terminal rewrites at their nearest instruction ID
    const end = block.instructions.length + 1;
    for (let i = 0; i < end; i++) {
      let instrId: EvaluationOrder;
      if (i < block.instructions.length) {
        const instrIdx = block.instructions.room[i];
        instrId = func.instructions.room[instrIdx].id;
      } else {
        instrId = terminalEvaluationOrder(block.terminal);
      }
      while (queuedRewrites.length > 0) {
        const rewrite = queuedRewrites.room[queuedRewrites.length - 1];
        if (evaluationOrderCmp(terminalRewriteInfoInstrId(rewrite), instrId) <= 0) {
          // Need to pop before calling handle_rewrite
          const queuedRewritesRewrite = (queuedRewrites.length > 0 ? queuedRewrites.pop() : null)!;
          handleRewrite(queuedRewritesRewrite, i, block, context);
        } else {
          break;
        }
      }
    }
    const finalPred = context.nextPred;
    if (finalPred !== null) {
      const id = context.nextBlockId;
      const kind = block.kind;
      const preds = pinned(indexSetFrom([finalPred]));
      const terminal = block.terminal;
      const instructions = pinned(
        astAllocVecFromSlice(subarray(block.instructions.room, context.instrSliceIdx, block.instructions.length)),
      );
      const phis = pinned(astAllocVec2<Pinned<Phi>>());
      const finalBlock = pinned(new BasicBlock(kind, id, instructions.moved(), terminal, preds.moved(), phis.moved()));
      const finalBlockId = finalBlock.id;
      context.rewrites.push(finalBlock);
      for (const b of context.rewrites.all()) nextBlocks.insert(b.id, b);
      rewrittenFinalBlocks.insert(block.id, finalBlockId);
    } else {
      nextBlocks.insert(block.id, block);
    }
  }
  func.body.blocks.become(nextBlocks);
  // Step 3: Repoint phis when they refer to a rewritten block
  for (const block of func.body.blocks.valuesMut<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>()) {
    for (const phi of block.phis.all()) {
      const keys = phi.operands.keys<Pinned<Place>, Records<Place>, Place>();
      const updates = pinned(new Vec<[u32, u32]>());
      for (const key of keys) {
        const blockId = rewrittenFinalBlocks.get(key);
        if (blockId === null) continue;
        updates.push([key, blockId]);
      }
      const all = updates.all();
      for (const [oldId, newId] of all) {
        const value = phi.operands.shiftRemove_2(oldId);
        if (value !== null) idMapInsert_BlockIdHirPlace(phi.operands, newId, value);
      }
    }
  }
  // Step 4: Fixup HIR to restore RPO, correct predecessors, renumber instructions
  pinned(reversePostorderBlocks(func.body));
  markPredecessors(func.body);
  markInstructionIds(func.body, func.instructions.all());
  // Step 5: Fix scope and identifier ranges to account for renumbered instructions
  fixScopeAndIdentifierRanges(func, env);
}

/**
 * Fix scope ranges after instruction renumbering.
 * Scope ranges should always align to start at the 'scope' terminal
 * and end at the first instruction of the fallthrough block.
 *
 * In TS, `identifier.mutableRange` and `scope.range` are the same object
 * reference (after InferReactiveScopeVariables). When scope.range is updated,
 * all identifiers with that scope automatically see the new range.
 * BUT: after MergeOverlappingReactiveScopesHIR, repointed identifiers have
 * mutableRange pointing to the OLD scope's range, NOT the root scope's range.
 * So only identifiers whose mutableRange matches their scope's pre-renumbering
 * range should be updated.
 *
 * Corresponds to TS `fixScopeAndIdentifierRanges`.
 */
function fixScopeAndIdentifierRanges(func: Pinned<HirFunction>, env: Pinned<Environment>): void {
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    const terminal = block.terminal;
    if (terminal.kind === TerminalKind.Scope || terminal.kind === TerminalKind.PrunedScope) {
      const { fallthrough, scope, id } = terminal;
      const fallthroughBlock = indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
        func.body.blocks,
        fallthrough,
        ownPosition,
        idMapEntriesValues_BlockIdBasicBlock,
      )!;
      const firstId =
        fallthroughBlock.instructions.length !== 0
          ? func.instructions.room[fallthroughBlock.instructions.room[0]].id
          : terminalEvaluationOrder(fallthroughBlock.terminal);
      env.scopes.room[scope].range.start = id;
      env.scopes.room[scope].range.end = firstId;
    }
  }
  // Sync identifier mutable ranges with their scope ranges, but ONLY
  // for identifiers whose mutableRange has the same identity as their
  // scope's range, which the updates above have not changed. In TS,
  // identifier.mutableRange and scope.range are only the same JS object
  // for identifiers that were the canonical representative when the scope
  // was created. After MergeOverlappingReactiveScopesHIR, repointed
  // identifiers have mutableRange pointing to the OLD scope's range,
  // not the root scope's range — so they should NOT be synced here.
  for (const identifier of env.identifiers.all()) {
    const scopeId = identifier.scope;
    if (scopeId !== null) {
      const scopeRange = env.scopes.room[scopeId].range;
      if (identifier.mutableRange.sameRange(scopeRange)) {
        identifier.mutableRange.start = scopeRange.start;
        identifier.mutableRange.end = scopeRange.end;
      }
    }
  }
}

// From src/react_compiler/inference/build_reactive_scope_terminals_hir.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
