"use on demand";
"use among threads";
import { Ref, failureOf } from "../../../rust/core.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ThrownCompilerError } from "../diagnostics/index.ts";
import type { Environment } from "../hir/environment.ts";
import { IdMap, idMapBlockIdUnitAstAllocDefault_Default, idMapEntriesInsert_BlockIdUnit } from "../hir/id-map.ts";
import type { BlockId, EvaluationOrder } from "../hir/index.ts";
import {
  type PrunedReactiveScopeBlock,
  type ReactiveFunction,
  type ReactiveInstruction,
  type ReactiveScopeBlock,
  type ReactiveStatement,
  ReactiveTerminalKind,
  type ReactiveTerminalStatement,
  type ReactiveValue,
  withTargetOfReactiveTerminal,
} from "../hir/reactive.ts";
import { indexSetInsert, newIndexSet } from "../index.ts";
import {
  ReactiveFunctionTransformTraverseScope,
  ReactiveFunctionTransformTraverseTerminal,
  ReactiveFunctionVisitorTraverseBlock,
  ReactiveFunctionVisitorTraversePrunedScope,
  ReactiveFunctionVisitorTraverseScope,
  ReactiveFunctionVisitorVisitBlock,
  ReactiveFunctionVisitorVisitInstruction,
  ReactiveFunctionVisitorVisitPrunedScope,
  ReactiveFunctionVisitorVisitValue,
  reactiveFunctionVisitorTraverseInstruction_CollectReferencedLabels2,
  reactiveFunctionVisitorTraverseValue_CollectReferencedLabels2,
  reactiveFunctionVisitorVisitBlock_CollectReferencedLabels2,
  transformReactiveFunction,
  traverseTerminal2,
  visitReactiveFunction,
} from "./visitors.ts";

/**
 * Rewrites block IDs to sequential values.
 * TS: `stabilizeBlockIds`
 */
export function stabilizeBlockIds(func: Pinned<ReactiveFunction>, env: Pinned<Environment>): void {
  // Pass 1: Collect referenced labels (preserving insertion order to match TS Set behavior)
  const referenced = pinned(newIndexSet(idMapBlockIdUnitAstAllocDefault_Default));
  const collector = new CollectReferencedLabels(env);
  visitReactiveFunction(func, collector, referenced, reactiveFunctionVisitorVisitBlock_CollectReferencedLabels2);
  // Build mappings: referenced block IDs -> sequential IDs (insertion-order deterministic)
  const mappings: Gc<Ref<Pinned<IdMap<BlockId, BlockId>>>> = new Ref<Pinned<IdMap<BlockId, BlockId>>>(IdMap.new());
  for (const blockId of referenced.keys<true, Vec<true>, true>()) {
    const len = mappings.value.len() >>> 0;
    const self = mappings.value.entry(blockId);
    const at = self.at;
    let at2: usize;
    if (at !== null) {
      at2 = at;
    } else {
      self.map.values.push(len);
      at2 = self.map.index.push(self.key);
    }
  }
  // Pass 2: Rewrite block IDs using ReactiveFunctionTransform
  const rewriter = pinned(new RewriteBlockIds(env));
  failureOf(() => transformReactiveFunction(func, rewriter, mappings.value), ThrownCompilerError);
}

export class CollectReferencedLabels implements Value {
  constructor(readonly env: Pinned<Environment>) {}

  reactiveFunctionVisitorEnv(): Pinned<Environment> {
    return this.env;
  }

  visitScope(scope: Pinned<ReactiveScopeBlock>, state: Pinned<IdMap<BlockId, true>>): void {
    const scopeData = this.env.scopes.room[scope.scope];
    const earlyReturn = scopeData.earlyReturnValue;
    if (earlyReturn !== null) indexSetInsert<BlockId, IdMap<BlockId, true>>(state, earlyReturn.label, idMapEntriesInsert_BlockIdUnit);
    ReactiveFunctionVisitorTraverseScope(this, scope, state, reactiveFunctionVisitorVisitBlock_CollectReferencedLabels2);
  }

  visitTerminal(stmt: Pinned<ReactiveTerminalStatement>, state: Pinned<IdMap<BlockId, true>>): void {
    const label = stmt.label;
    if (label !== null) {
      if (!label.implicit) indexSetInsert<BlockId, IdMap<BlockId, true>>(state, label.id, idMapEntriesInsert_BlockIdUnit);
    }
    traverseTerminal2(this, stmt, state, OfCollectReferencedLabels);
  }
}

function getOrInsertMapping(mappings: Pinned<IdMap<BlockId, BlockId>>, id: BlockId): BlockId {
  const len = mappings.len() >>> 0;
  const self = mappings.entry(id);
  const at = self.at;
  let at2: usize;
  if (at !== null) {
    at2 = at;
  } else {
    self.map.values.push(len);
    at2 = self.map.index.push(self.key);
  }
  return self.map.values.room[at2];
}

/** TS: `class RewriteBlockIds extends ReactiveFunctionVisitor<Map<BlockId, BlockId>>` */
class RewriteBlockIds implements Value {
  constructor(public env: Pinned<Environment>) {}

  reactiveFunctionTransformEnv(this: Pinned<RewriteBlockIds>): Pinned<Environment> {
    return this.env;
  }

  visitScope(this: Pinned<RewriteBlockIds>, scope: Pinned<ReactiveScopeBlock>, state: Pinned<IdMap<BlockId, BlockId>>): void {
    const at = scope.scope;
    const scopeData = this.env.scopes.room[at];
    const earlyReturn = scopeData.earlyReturnValue;
    if (earlyReturn !== null) {
      const next = getOrInsertMapping(state, scopeData.earlyReturnValue!.label);
      scopeData.earlyReturnValue = scopeData.earlyReturnValue!.withLabel(next);
    }
    ReactiveFunctionTransformTraverseScope(this, scope, state);
  }

  visitTerminal(this: Pinned<RewriteBlockIds>, stmt: Pinned<ReactiveTerminalStatement>, state: Pinned<IdMap<BlockId, BlockId>>): void {
    if (stmt.label !== null) {
      const next = getOrInsertMapping(state, stmt.label.id);
      stmt.label = stmt.label.withId(next);
    }
    const terminal = stmt.terminal;
    if (terminal.kind === ReactiveTerminalKind.Break || terminal.kind === ReactiveTerminalKind.Continue) {
      let target: u32 = terminal.target;
      target = getOrInsertMapping(state, target);
      stmt.terminal = withTargetOfReactiveTerminal(stmt.terminal, target);
    }
    ReactiveFunctionTransformTraverseTerminal(this, stmt, state);
  }
}

export class OfCollectReferencedLabels {
  static visitValue(self: CollectReferencedLabels, id: EvaluationOrder, value2: ReactiveValue, state: Pinned<IdMap<BlockId, true>>): void {
    "use inline";
    return ReactiveFunctionVisitorVisitValue<CollectReferencedLabels, Pinned<IdMap<BlockId, true>>>(
      self,
      id,
      value2,
      state,
      reactiveFunctionVisitorTraverseValue_CollectReferencedLabels2,
    );
  }

  static visitBlock(self: CollectReferencedLabels, block: Pinned<Vec<ReactiveStatement>>, state: Pinned<IdMap<BlockId, true>>): void {
    "use inline";
    return ReactiveFunctionVisitorVisitBlock<CollectReferencedLabels, typeof OfCollectReferencedLabels, Pinned<IdMap<BlockId, true>>>(
      self,
      block,
      state,
      OfCollectReferencedLabels,
    );
  }

  static traversePrunedScope(
    self: CollectReferencedLabels,
    scope: Pinned<PrunedReactiveScopeBlock>,
    state: Pinned<IdMap<BlockId, true>>,
  ): void {
    "use inline";
    return ReactiveFunctionVisitorTraversePrunedScope<
      CollectReferencedLabels,
      typeof OfCollectReferencedLabels,
      Pinned<IdMap<BlockId, true>>
    >(self, scope, state, OfCollectReferencedLabels);
  }

  static traverseBlock(self: CollectReferencedLabels, block: Pinned<Vec<ReactiveStatement>>, state: Pinned<IdMap<BlockId, true>>): void {
    "use inline";
    return ReactiveFunctionVisitorTraverseBlock<CollectReferencedLabels, typeof OfCollectReferencedLabels, Pinned<IdMap<BlockId, true>>>(
      self,
      block,
      state,
      OfCollectReferencedLabels,
    );
  }

  static visitInstruction(
    self: CollectReferencedLabels,
    instruction: Pinned<ReactiveInstruction>,
    state: Pinned<IdMap<BlockId, true>>,
  ): void {
    "use inline";
    return ReactiveFunctionVisitorVisitInstruction<CollectReferencedLabels, IdMap<BlockId, true>>(
      self,
      instruction,
      state,
      reactiveFunctionVisitorTraverseInstruction_CollectReferencedLabels2,
    );
  }

  static visitScope(
    collectReferencedLabels: CollectReferencedLabels,
    scope: Pinned<ReactiveScopeBlock>,
    state: Pinned<IdMap<BlockId, true>>,
  ): void {
    "use inline";
    return collectReferencedLabels.visitScope(scope, state);
  }

  static visitPrunedScope(
    self: CollectReferencedLabels,
    scope: Pinned<PrunedReactiveScopeBlock>,
    state: Pinned<IdMap<BlockId, true>>,
  ): void {
    "use inline";
    return ReactiveFunctionVisitorVisitPrunedScope<CollectReferencedLabels, typeof OfCollectReferencedLabels, Pinned<IdMap<BlockId, true>>>(
      self,
      scope,
      state,
      OfCollectReferencedLabels,
    );
  }

  static visitTerminal(
    collectReferencedLabels: CollectReferencedLabels,
    stmt: Pinned<ReactiveTerminalStatement>,
    state: Pinned<IdMap<BlockId, true>>,
  ): void {
    "use inline";
    return collectReferencedLabels.visitTerminal(stmt, state);
  }
}

// From src/react_compiler/reactive_scopes/stabilize_block_ids.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
