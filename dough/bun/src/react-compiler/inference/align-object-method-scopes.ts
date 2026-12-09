"use on demand";
"use among threads";
import { type Aim, aim, aimed, oneOf } from "../../../rust/pointers.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import "../../model/rustc-hash.ts";
import { type Entry, EntryKind, HashMap, Keys, type VacantEntry } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { CompilerDiagnostic, ThrownCompilerDiagnostic, coldInvariant } from "../diagnostics/index.ts";
import type { Environment } from "../hir/environment.ts";
import {
  type BasicBlock,
  type EvaluationOrder,
  type HirFunction,
  type IdentifierId,
  InstructionValueKind,
  type MutableRangeId,
  OfIdentifierId,
  OfScopeId,
  type ScopeId,
  objectPropertyOrSpreadPlace,
} from "../hir/index.ts";
import { DisjointSet } from "../index.ts";
import { nestedTooDeeply } from "../lowering/index.ts";
import { placeholderFunction } from "../ssa/enter-ssa.ts";

/**
 * Identifies ObjectMethod lvalue identifiers and then finds ObjectExpression
 * instructions whose operands reference those methods. Returns a disjoint set
 * of scopes that must be merged.
 */
function findScopesToMerge(func: Pinned<HirFunction>, env: Pinned<Environment>): DisjointSet<ScopeId> {
  const objectMethodDecls = pinned(HashSet.default2<IdentifierId, typeof OfIdentifierId>(OfIdentifierId));
  const mergedScopes = pinned(DisjointSet.new());
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      const x = instr.value;
      if (x.kind === InstructionValueKind.ObjectMethod) {
        objectMethodDecls.insert(instr.lvalue.identifier);
      } else if (x.kind === InstructionValueKind.ObjectExpression) {
        for (const propOrSpread of x.properties.all()) {
          const operandPlace = objectPropertyOrSpreadPlace(propOrSpread);
          if (objectMethodDecls.has(operandPlace.identifier)) {
            const operandScope = env.identifiers.room[operandPlace.identifier].scope;
            const lvalueScope = env.identifiers.room[instr.lvalue.identifier].scope;
            if (operandScope !== null && lvalueScope !== null) {
              mergedScopes.union([operandScope, lvalueScope]);
            } else if (!(operandScope === null && lvalueScope === null && !env.enableMemoization())) {
              // No scopes exist without memoization. Upstream throws here.
              // TS: CompilerError.invariant(operandScope != null && lvalueScope != null, ...)
              throw new ThrownCompilerDiagnostic(
                CompilerDiagnostic.from(
                  coldInvariant("Internal error: Expected all ObjectExpressions and ObjectMethods to have non-null scope.", null, null),
                ),
              );
            }
          }
        }
      }
    }
  }
  return mergedScopes.moved();
}

/**
 * Aligns object method scopes so that ObjectMethod values and their enclosing
 * ObjectExpression share the same scope.
 *
 * Corresponds to TS `alignObjectMethodScopes(fn: HIRFunction): void`.
 */
export function alignObjectMethodScopes(func: Pinned<HirFunction>, env: Pinned<Environment>): void {
  if (!env.hasStack()) throw new ThrownCompilerDiagnostic(nestedTooDeeply());
  // Handle inner functions first (TS recurses before processing the outer function)
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      const x = instr.value;
      if (x.kind === InstructionValueKind.FunctionExpression || x.kind === InstructionValueKind.ObjectMethod) {
        const funcId = x.loweredFunc.func;
        const innerFunc = env.functions.room[funcId];
        env.functions.room[funcId] = placeholderFunction();
        alignObjectMethodScopes(innerFunc, env);
        env.functions.room[funcId] = innerFunc;
      }
    }
  }
  const mergedScopes = pinned(findScopesToMerge(func, env));
  // Step 1: Merge affected scopes to their canonical root.
  // Use a HashMap to accumulate min/max across all scopes mapping to the same root,
  // matching TS behavior where root.range is updated in-place during iteration.
  const rangeUpdates = pinned(HashMap.default2<ScopeId, [EvaluationOrder, EvaluationOrder], typeof OfScopeId>(OfScopeId));
  mergedScopes.forEach((scopeId, rootId) => {
    if (scopeId === rootId) return;
    const scopeRange = pinned(env.scopes.room[scopeId].range.clone());
    const rootRange = pinned(env.scopes.room[rootId].range.clone());
    const entry: Entry<
      ScopeId,
      [EvaluationOrder, EvaluationOrder],
      VacantEntry<ScopeId, [EvaluationOrder, EvaluationOrder]>
    > = rangeUpdates.entry(rootId);
    let evaluationOrder: Aim<[EvaluationOrder, EvaluationOrder]>;
    if (entry.kind === EntryKind.Occupied) {
      const it = entry.value;
      const at = it.at;
      evaluationOrder = oneOf(it.rows.values.room, at);
    } else {
      const it = entry.value;
      const at = it.rows.add(it.hash, it.key, [rootRange.start, rootRange.end]);
      evaluationOrder = oneOf(it.rows.values.room, at);
    }
    const evaluationOrder2: Aim<[EvaluationOrder, EvaluationOrder]> = evaluationOrder;
    aim<[u32, u32]>(evaluationOrder2, [
      Math.min(aimed<[u32, u32]>(evaluationOrder2)[0], scopeRange.start),
      aimed<[u32, u32]>(evaluationOrder2)[1],
    ]);
    aim<[u32, u32]>(evaluationOrder2, [
      aimed<[u32, u32]>(evaluationOrder2)[0],
      Math.max(aimed<[u32, u32]>(evaluationOrder2)[1], scopeRange.end),
    ]);
  });
  // Save original scope range IDs before updating
  const iterator: Pinned<Keys<ScopeId, [EvaluationOrder, EvaluationOrder], [EvaluationOrder, EvaluationOrder]>> = new Keys<
    ScopeId,
    [EvaluationOrder, EvaluationOrder],
    [EvaluationOrder, EvaluationOrder]
  >(rangeUpdates.iter<[EvaluationOrder, EvaluationOrder], [EvaluationOrder, EvaluationOrder]>());
  const map = pinned(HashMap.default2<ScopeId, MutableRangeId, typeof OfScopeId>(OfScopeId));
  for (let rootId: ScopeId | null = iterator.next(); rootId !== null; rootId = iterator.next()) {
    const rangeId = env.scopes.room[rootId].range.id;
    map.insert(rootId, rangeId);
  }
  const rangeUpdatesIterator = pinned(rangeUpdates.iter<[EvaluationOrder, EvaluationOrder], [EvaluationOrder, EvaluationOrder]>());
  for (let next = rangeUpdatesIterator.next(); next !== null; next = rangeUpdatesIterator.next()) {
    const rootId = next[0];
    const newStart = next[1][0];
    const newEnd = next[1][1];
    env.scopes.room[rootId].range.start = newStart;
    env.scopes.room[rootId].range.end = newEnd;
  }
  // Sync identifier mutable_ranges that shared the old scope range.
  // Uses MutableRangeId for exact identity matching instead of value comparison.
  // This runs for each nested function, and the identifiers are those of all functions.
  if (map.rows.keys.length !== 0) {
    for (const identifier of env.identifiers.all()) {
      const scopeId = identifier.scope;
      if (scopeId !== null) {
        const origRangeId = map.lookUp(scopeId);
        if (origRangeId !== undefined) {
          if (identifier.mutableRange.id === origRangeId) {
            const newRange = env.scopes.room[scopeId].range;
            identifier.mutableRange.start = newRange.start;
            identifier.mutableRange.end = newRange.end;
          }
        }
      }
    }
  }
  // Step 2: Repoint identifiers whose scopes were merged
  // Build a map from old scope -> root scope for quick lookup
  const scopeRemap = pinned(HashMap.default2<ScopeId, ScopeId, typeof OfScopeId>(OfScopeId));
  mergedScopes.forEach((scopeId, rootId) => {
    if (scopeId !== rootId) {
      scopeRemap.insert(scopeId, rootId);
      return;
    }
  });
  const keys = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const funcEntriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count2 = Math.min(keys.length, funcEntriesValues.length);
  for (let i = 0; i < count2; i++) {
    const block = funcEntriesValues[i];
    for (const instrId of block.instructions.all()) {
      const lvalueId = func.instructions.room[instrId].lvalue.identifier;
      const currentScope = env.identifiers.room[lvalueId].scope;
      if (currentScope !== null) {
        const root = scopeRemap.lookUp(currentScope);
        if (root !== undefined) {
          env.identifiers.room[lvalueId].scope = root;
        }
      }
    }
  }
}

// From src/react_compiler/inference/align_object_method_scopes.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
