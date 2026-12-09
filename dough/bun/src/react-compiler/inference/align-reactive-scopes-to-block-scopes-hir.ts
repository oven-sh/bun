"use on demand";
"use among threads";
import { positionFrom } from "../../../rust/lists.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ownPosition } from "../../common/traits.ts";
import "../../model/rustc-hash.ts";
import { HashSet, Iter } from "../../model/std/collections/hash/set.ts";
import { CompilerDiagnostic, ThrownCompilerDiagnostic, ThrownCompilerError, coldInvariant, invariant } from "../diagnostics/index.ts";
import type { Environment } from "../hir/environment.ts";
import { IdMap, idMapEntriesValues_BlockIdBasicBlock } from "../hir/id-map.ts";
import {
  type BasicBlock,
  type BlockId,
  BlockKind,
  type EvaluationOrder,
  type HirFunction,
  type IdentifierId,
  type MutableRange,
  OfScopeId,
  type Place,
  type ScopeId,
  type Terminal,
  TerminalKind,
  evaluationOrderCmp,
  terminalEvaluationOrder,
} from "../hir/index.ts";
import {
  eachInstructionValueOperandIds,
  eachTerminalAllSuccessors,
  lvalues,
  terminalFallthrough,
  terminalOperands,
} from "../hir/visitors.ts";
import { indexMapGet } from "../index.ts";

/**
 * Tracks the value range for a value block. The `children` field from the TS
 * implementation is only used for debug output and is omitted here.
 */
class ValueBlockNode implements Value {
  constructor(readonly valueRange: Inline<Pinned<MutableRange>>) {}

  moved(): ValueBlockNode {
    return new ValueBlockNode(this.valueRange.moved());
  }

  become(this: Pinned<ValueBlockNode>, other: ValueBlockNode): void {
    this.valueRange.become(other.valueRange);
  }

  swapWith(this: Pinned<ValueBlockNode>, other: Pinned<ValueBlockNode>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  clone(this: Pinned<ValueBlockNode>): ValueBlockNode {
    return new ValueBlockNode(this.valueRange.clone());
  }
}

/**
 * Returns all block IDs referenced by a terminal, including both direct
 * successors and fallthrough.
 */
function allTerminalBlockIds(terminal: Terminal): Vec<BlockId> {
  "use inline";
  return eachTerminalAllSuccessors(terminal);
}

function blockFirstId(func: Pinned<HirFunction>, blockId: BlockId): EvaluationOrder {
  const block = indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
    func.body.blocks,
    blockId,
    ownPosition,
    idMapEntriesValues_BlockIdBasicBlock,
  )!;
  if (block.instructions.length !== 0) return func.instructions.room[block.instructions.room[0]].id;
  return terminalEvaluationOrder(block.terminal);
}

class BlockFallthroughRange implements Value {
  constructor(
    public fallthrough: BlockId,
    readonly range: Inline<Pinned<MutableRange>>,
  ) {}

  moved(): BlockFallthroughRange {
    return new BlockFallthroughRange(this.fallthrough, this.range.moved());
  }

  become(this: Pinned<BlockFallthroughRange>, other: BlockFallthroughRange): void {
    this.fallthrough = other.fallthrough;
    this.range.become(other.range);
  }

  clone(this: Pinned<BlockFallthroughRange>): BlockFallthroughRange {
    return new BlockFallthroughRange(this.fallthrough, this.range.clone());
  }
}

/**
 * Aligns reactive scope boundaries to block scope boundaries in the HIR.
 *
 * This pass updates reactive scope boundaries to align to control flow
 * boundaries. For example, if a scope ends partway through an if consequent,
 * the scope is extended to the end of the consequent block.
 */
export function alignReactiveScopesToBlockScopesHir(func: Pinned<HirFunction>, env: Pinned<Environment>): void {
  const activeBlockFallthroughRanges = pinned(new Records<BlockFallthroughRange>());
  const activeScopes = pinned(HashSet.default2<ScopeId, typeof OfScopeId>(OfScopeId));
  const seen = pinned(HashSet.default2<ScopeId, typeof OfScopeId>(OfScopeId));
  const valueBlockNodes = pinned(IdMap.new_2<Pinned<ValueBlockNode>>());
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const blockId = all[i];
    const block = entriesValues[i];
    const startingId = blockFirstId(func, blockId);
    // Retain only active scopes whose range.end > startingId
    activeScopes.retain(given => evaluationOrderCmp(env.scopes.room[given].range.end, startingId) > 0);
    // Check if we've reached a fallthrough block
    if (activeBlockFallthroughRanges.length > 0) {
      const top = pinned(activeBlockFallthroughRanges.room[activeBlockFallthroughRanges.length - 1].clone());
      if (top.fallthrough === blockId) {
        activeBlockFallthroughRanges.length > 0 ? pinned(activeBlockFallthroughRanges.pop()) : null;
        // All active scopes overlap this block-fallthrough range;
        // extend their start to include the range start.
        const iterator: Pinned<Iter<ScopeId>> = new Iter<ScopeId>(activeScopes.all.all(), 0);
        for (let scopeId: ScopeId | null = iterator.next(); scopeId !== null; scopeId = iterator.next()) {
          const scope = env.scopes.room[scopeId];
          const other = scope.range.start;
          const start = top.range.start;
          scope.range.start = evaluationOrderCmp(start, other) < 0 ? start : other;
        }
      }
    }
    const valueBlockNode = valueBlockNodes.get(blockId);
    const node: Pinned<ValueBlockNode> | null = valueBlockNode !== null ? valueBlockNode.clone() : null;
    // Visit instruction lvalues and operands
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      const evalOrder = instr.id;
      const iterator = pinned(lvalues(instr));
      for (let operand: Pinned<Place> | null = iterator.next(); operand !== null; operand = iterator.next()) {
        recordPlaceId(evalOrder, operand.identifier, node, env, activeScopes, seen);
      }
      const operandIds = pinned(eachInstructionValueOperandIds(instr.value, env));
      for (const operandId of operandIds.all()) recordPlaceId(evalOrder, operandId, node, env, activeScopes, seen);
    }
    // Visit terminal operands
    const terminalEvalOrder = terminalEvaluationOrder(block.terminal);
    const iterator = pinned(terminalOperands(block.terminal));
    for (let operand = iterator.next(); operand !== null; operand = iterator.next()) {
      recordPlaceId(terminalEvalOrder, operand.identifier, node, env, activeScopes, seen);
    }
    const terminal = block.terminal;
    const fallthrough = terminalFallthrough(terminal);
    const isBranch = terminal.kind === TerminalKind.Branch;
    const isGoto = terminal.kind === TerminalKind.Goto ? terminal.block : null;
    const isTernaryLogicalOptional =
      terminal.kind === TerminalKind.Ternary || terminal.kind === TerminalKind.Logical || terminal.kind === TerminalKind.Optional;
    const allSuccessors = pinned(allTerminalBlockIds(terminal));
    // Handle fallthrough logic
    if (fallthrough !== null) {
      if (!isBranch) {
        const nextId = blockFirstId(func, fallthrough);
        const iterator: Pinned<Iter<ScopeId>> = new Iter<ScopeId>(activeScopes.all.all(), 0);
        for (let scopeId: ScopeId | null = iterator.next(); scopeId !== null; scopeId = iterator.next()) {
          const scope = env.scopes.room[scopeId];
          if (evaluationOrderCmp(scope.range.end, terminalEvalOrder) > 0) {
            const other = scope.range.end;
            scope.range.end = evaluationOrderCmp(nextId, other) < 0 ? other : nextId;
          }
        }
        activeBlockFallthroughRanges.push(new BlockFallthroughRange(fallthrough, env.newMutableRange(terminalEvalOrder, nextId)));
        invariant(!valueBlockNodes.containsKey(fallthrough), "Expect hir blocks to have unique fallthroughs");
        if (node !== null) valueBlockNodes.insert_2<Pinned<ValueBlockNode>>(fallthrough, node.clone());
      }
    } else if (isGoto !== null) {
      // Handle goto to label
      const blockFallthroughRanges = activeBlockFallthroughRanges.all();
      const startPos = positionFrom(0, blockFallthroughRanges.length, i2 => blockFallthroughRanges[i2].fallthrough === isGoto);
      const topIdx: usize | null = activeBlockFallthroughRanges.length === 0 ? null : activeBlockFallthroughRanges.length - 1;
      if (startPos !== null && topIdx !== startPos) {
        const startRange = pinned(activeBlockFallthroughRanges.room[startPos].clone());
        const firstId = blockFirstId(func, startRange.fallthrough);
        const iterator: Pinned<Iter<ScopeId>> = new Iter<ScopeId>(activeScopes.all.all(), 0);
        for (let scopeId: ScopeId | null = iterator.next(); scopeId !== null; scopeId = iterator.next()) {
          const scope = env.scopes.room[scopeId];
          if (evaluationOrderCmp(scope.range.end, terminalEvalOrder) <= 0) continue;
          const other = startRange.range.start;
          const start = scope.range.start;
          scope.range.start = evaluationOrderCmp(start, other) < 0 ? start : other;
          const end = scope.range.end;
          scope.range.end = evaluationOrderCmp(end, firstId) < 0 ? firstId : end;
        }
      }
    }
    // Visit all successors to set up value block nodes
    for (const successor of allSuccessors.all()) {
      if (valueBlockNodes.containsKey(successor)) continue;
      const successorBlock = indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
        func.body.blocks,
        successor,
        ownPosition,
        idMapEntriesValues_BlockIdBasicBlock,
      )!;
      if (!(successorBlock.kind === BlockKind.Block || (successorBlock.kind as BlockKind) === BlockKind.Catch)) {
        if (node === null || isTernaryLogicalOptional) {
          // Block or catch kind: don't create a value block node
          // Create a new node when transitioning non-value -> value,
          // or for ternary/logical/optional terminals.
          let valueRange: Pinned<MutableRange>;
          if (node === null) {
            // Transition from block -> value block
            let ft: BlockId;
            try {
              if (fallthrough === null) throw new ThrownCompilerError(coldInvariant("Expected a fallthrough for value block", null, null));
              ft = fallthrough;
            } catch (e) {
              if (!(e instanceof ThrownCompilerError)) throw e;
              throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(e.error));
            }
            const nextId = blockFirstId(func, ft);
            valueRange = env.newMutableRange(terminalEvalOrder, nextId);
          } else {
            // Value -> value transition (ternary/logical/optional): reuse range
            valueRange = node.valueRange.clone();
          }
          valueBlockNodes.insert_2<Pinned<ValueBlockNode>>(successor, new ValueBlockNode(valueRange.moved()));
        } else if (node !== null) {
          // Value -> value block transition: reuse the node
          valueBlockNodes.insert_2<Pinned<ValueBlockNode>>(successor, node.clone());
        }
      }
    }
  }
  // Sync identifier mutable_range with their scope's range, but ONLY for
  // identifiers whose mutable_range has the identity of their scope's range,
  // which this pass has not changed. In TS, identifier.mutableRange and
  // scope.range are only the same JS object for identifiers that were the
  // "canonical" representative when the scope was created. Other identifiers
  // in the same scope have independent mutableRange objects that should NOT
  // be updated when the scope's range changes.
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

/**
 * Records a place's scope as active and adjusts scope ranges for value blocks.
 *
 * Mirrors TS `recordPlace(id, place, node)`.
 */
function recordPlaceId(
  id: EvaluationOrder,
  identifierId: IdentifierId,
  node: Pinned<ValueBlockNode> | null,
  env: Pinned<Environment>,
  activeScopes: Pinned<HashSet<ScopeId, typeof OfScopeId>>,
  seen: Pinned<HashSet<ScopeId, typeof OfScopeId>>,
): void {
  // Get the scope for this identifier, if active at this instruction
  const scopeId = env.identifiers.room[identifierId].scope;
  let scopeId2: ScopeId | null;
  if (scopeId !== null) {
    const scope = env.scopes.room[scopeId];
    if (evaluationOrderCmp(id, scope.range.start) >= 0 && evaluationOrderCmp(id, scope.range.end) < 0) scopeId2 = scopeId;
    else scopeId2 = null;
  } else {
    scopeId2 = null;
  }
  if (scopeId2 !== null) {
    const scopeId = scopeId2;
    activeScopes.insert(scopeId);
    if (seen.has(scopeId)) return;
    seen.insert(scopeId);
    if (node !== null) {
      const scope = env.scopes.room[scopeId];
      const other = node.valueRange.start;
      const evaluationOrder = scope.range.start;
      scope.range.start = evaluationOrderCmp(evaluationOrder, other) < 0 ? evaluationOrder : other;
      const end = node.valueRange.end;
      const scopeEnd = scope.range.end;
      scope.range.end = evaluationOrderCmp(scopeEnd, end) < 0 ? end : scopeEnd;
    }
  }
}

// From src/react_compiler/inference/align_reactive_scopes_to_block_scopes_hir.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
