"use on demand";
"use among threads";
import { formatted } from "../../../rust/formatting.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import "../../model/rustc-hash.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { CompilerDiagnostic, ErrorCategory, ThrownCompilerDiagnostic } from "../diagnostics/index.ts";
import type { Environment } from "../hir/environment.ts";
import {
  type EvaluationOrder,
  OfScopeId,
  type Place,
  type ScopeId,
  evaluationOrderCmp,
  evaluationOrderFmt,
  scopeIdFmt,
} from "../hir/index.ts";
import type {
  PrunedReactiveScopeBlock,
  ReactiveFunction,
  ReactiveInstruction,
  ReactiveScopeBlock,
  ReactiveStatement,
  ReactiveTerminalStatement,
  ReactiveValue,
} from "../hir/reactive.ts";
import {
  ReactiveFunctionVisitorTraverseBlock,
  ReactiveFunctionVisitorTraversePrunedScope,
  ReactiveFunctionVisitorTraverseScope,
  ReactiveFunctionVisitorVisitBlock,
  ReactiveFunctionVisitorVisitInstruction,
  ReactiveFunctionVisitorVisitPrunedScope,
  ReactiveFunctionVisitorVisitTerminal,
  ReactiveFunctionVisitorVisitValue,
  reactiveFunctionVisitorTraverseInstruction_CheckInstructionsAgainstScopesVisitor2,
  reactiveFunctionVisitorTraverseInstruction_FindAllScopesVisitor2,
  reactiveFunctionVisitorTraverseTerminal_CheckInstructionsAgainstScopesVisitor2,
  reactiveFunctionVisitorTraverseTerminal_FindAllScopesVisitor2,
  reactiveFunctionVisitorTraverseValue_FindAllScopesVisitor2,
  reactiveFunctionVisitorVisitBlock_CheckInstructionsAgainstScopesVisitor2,
  reactiveFunctionVisitorVisitBlock_FindAllScopesVisitor2,
  visitReactiveFunction,
} from "./visitors.ts";

/**
 * Assert that scope instructions are within their scopes.
 * Two-pass visitor:
 * 1. Collect all scope IDs
 * 2. Check that places referencing those scopes are within active scope blocks
 */
export function assertScopeInstructionsWithinScopes(func: Pinned<ReactiveFunction>, env: Pinned<Environment>): void {
  // Pass 1: Collect all scope IDs
  const existingScopes = pinned(HashSet.default2<ScopeId, typeof OfScopeId>(OfScopeId));
  const findVisitor = new FindAllScopesVisitor(env);
  visitReactiveFunction(func, findVisitor, existingScopes, reactiveFunctionVisitorVisitBlock_FindAllScopesVisitor2);
  // Pass 2: Check instructions against scopes
  const checkVisitor = new CheckInstructionsAgainstScopesVisitor(env);
  const checkState = pinned(new CheckState(existingScopes.moved(), HashSet.default2(OfScopeId), null));
  visitReactiveFunction(func, checkVisitor, checkState, reactiveFunctionVisitorVisitBlock_CheckInstructionsAgainstScopesVisitor2);
  const err = checkState.error;
  if (err !== null) throw new ThrownCompilerDiagnostic(err);
}

export class FindAllScopesVisitor implements Value {
  constructor(readonly env: Pinned<Environment>) {}

  reactiveFunctionVisitorEnv(): Pinned<Environment> {
    return this.env;
  }

  visitScope(scope: Pinned<ReactiveScopeBlock>, state: Pinned<HashSet<ScopeId, typeof OfScopeId>>): void {
    "use inline";
    ReactiveFunctionVisitorTraverseScope(this, scope, state, reactiveFunctionVisitorVisitBlock_FindAllScopesVisitor2);
    state.insert(scope.scope);
  }
}

export class CheckState implements Value {
  constructor(
    readonly existingScopes: Inline<Pinned<HashSet<ScopeId, typeof OfScopeId>>>,
    readonly activeScopes: Inline<Pinned<HashSet<ScopeId, typeof OfScopeId>>>,
    public error: Pinned<CompilerDiagnostic> | null,
  ) {}
}

export class CheckInstructionsAgainstScopesVisitor implements Value {
  constructor(readonly env: Pinned<Environment>) {}

  reactiveFunctionVisitorEnv(): Pinned<Environment> {
    return this.env;
  }

  visitPlace(id: EvaluationOrder, place: Pinned<Place>, state: Pinned<CheckState>): void {
    // getPlaceScope: check if the place's identifier has a scope that is active at this id
    const identifier = this.env.identifiers.room[place.identifier];
    const scopeId = identifier.scope;
    if (scopeId !== null) {
      const scope = this.env.scopes.room[scopeId];
      // isScopeActive: id >= scope.range.start && id < scope.range.end
      const isActiveAtId = evaluationOrderCmp(id, scope.range.start) >= 0 && evaluationOrderCmp(id, scope.range.end) < 0;
      if (isActiveAtId) {
        if (state.existingScopes.has(scopeId)) {
          if (!state.activeScopes.has(scopeId)) {
            state.error = CompilerDiagnostic.new(
              ErrorCategory.Invariant,
              "Encountered an instruction that should be part of a scope, but where that scope has already completed",
              `Instruction [${formatted(f => evaluationOrderFmt(id, f))}] is part of scope @${formatted(f => scopeIdFmt(scopeId, f))}, but that scope has already completed`,
            );
          }
        }
      }
    }
  }

  visitScope(scope: Pinned<ReactiveScopeBlock>, state: Pinned<CheckState>): void {
    "use inline";
    state.activeScopes.insert(scope.scope);
    ReactiveFunctionVisitorTraverseScope(this, scope, state, reactiveFunctionVisitorVisitBlock_CheckInstructionsAgainstScopesVisitor2);
    state.activeScopes.remove(scope.scope);
  }
}

export class OfFindAllScopesVisitor {
  static visitValue(
    self: FindAllScopesVisitor,
    id: EvaluationOrder,
    value2: ReactiveValue,
    state: Pinned<HashSet<ScopeId, typeof OfScopeId>>,
  ): void {
    "use inline";
    return ReactiveFunctionVisitorVisitValue<FindAllScopesVisitor, Pinned<HashSet<ScopeId, typeof OfScopeId>>>(
      self,
      id,
      value2,
      state,
      reactiveFunctionVisitorTraverseValue_FindAllScopesVisitor2,
    );
  }

  static visitBlock(
    self: FindAllScopesVisitor,
    block: Pinned<Vec<ReactiveStatement>>,
    state: Pinned<HashSet<ScopeId, typeof OfScopeId>>,
  ): void {
    "use inline";
    return ReactiveFunctionVisitorVisitBlock<
      FindAllScopesVisitor,
      typeof OfFindAllScopesVisitor,
      Pinned<HashSet<ScopeId, typeof OfScopeId>>
    >(self, block, state, OfFindAllScopesVisitor);
  }

  static traversePrunedScope(
    self: FindAllScopesVisitor,
    scope: Pinned<PrunedReactiveScopeBlock>,
    state: Pinned<HashSet<ScopeId, typeof OfScopeId>>,
  ): void {
    "use inline";
    return ReactiveFunctionVisitorTraversePrunedScope<
      FindAllScopesVisitor,
      typeof OfFindAllScopesVisitor,
      Pinned<HashSet<ScopeId, typeof OfScopeId>>
    >(self, scope, state, OfFindAllScopesVisitor);
  }

  static traverseBlock(
    self: FindAllScopesVisitor,
    block: Pinned<Vec<ReactiveStatement>>,
    state: Pinned<HashSet<ScopeId, typeof OfScopeId>>,
  ): void {
    "use inline";
    return ReactiveFunctionVisitorTraverseBlock<
      FindAllScopesVisitor,
      typeof OfFindAllScopesVisitor,
      Pinned<HashSet<ScopeId, typeof OfScopeId>>
    >(self, block, state, OfFindAllScopesVisitor);
  }

  static visitInstruction(
    self: FindAllScopesVisitor,
    instruction: Pinned<ReactiveInstruction>,
    state: Pinned<HashSet<ScopeId, typeof OfScopeId>>,
  ): void {
    "use inline";
    return ReactiveFunctionVisitorVisitInstruction<FindAllScopesVisitor, HashSet<ScopeId, typeof OfScopeId>>(
      self,
      instruction,
      state,
      reactiveFunctionVisitorTraverseInstruction_FindAllScopesVisitor2,
    );
  }

  static visitScope(
    findAllScopesVisitor: FindAllScopesVisitor,
    scope: Pinned<ReactiveScopeBlock>,
    state: Pinned<HashSet<ScopeId, typeof OfScopeId>>,
  ): void {
    "use inline";
    return findAllScopesVisitor.visitScope(scope, state);
  }

  static visitPrunedScope(
    self: FindAllScopesVisitor,
    scope: Pinned<PrunedReactiveScopeBlock>,
    state: Pinned<HashSet<ScopeId, typeof OfScopeId>>,
  ): void {
    "use inline";
    return ReactiveFunctionVisitorVisitPrunedScope<
      FindAllScopesVisitor,
      typeof OfFindAllScopesVisitor,
      Pinned<HashSet<ScopeId, typeof OfScopeId>>
    >(self, scope, state, OfFindAllScopesVisitor);
  }

  static visitTerminal(
    self: FindAllScopesVisitor,
    stmt: Pinned<ReactiveTerminalStatement>,
    state: Pinned<HashSet<ScopeId, typeof OfScopeId>>,
  ): void {
    "use inline";
    return ReactiveFunctionVisitorVisitTerminal<FindAllScopesVisitor, HashSet<ScopeId, typeof OfScopeId>>(
      self,
      stmt,
      state,
      reactiveFunctionVisitorTraverseTerminal_FindAllScopesVisitor2,
    );
  }
}

export class OfCheckInstructionsAgainstScopesVisitor {
  static traversePrunedScope(
    self: CheckInstructionsAgainstScopesVisitor,
    scope: Pinned<PrunedReactiveScopeBlock>,
    state: Pinned<CheckState>,
  ): void {
    "use inline";
    return ReactiveFunctionVisitorTraversePrunedScope<
      CheckInstructionsAgainstScopesVisitor,
      typeof OfCheckInstructionsAgainstScopesVisitor,
      Pinned<CheckState>
    >(self, scope, state, OfCheckInstructionsAgainstScopesVisitor);
  }

  static visitBlock(self: CheckInstructionsAgainstScopesVisitor, block: Pinned<Vec<ReactiveStatement>>, state: Pinned<CheckState>): void {
    "use inline";
    return ReactiveFunctionVisitorVisitBlock<
      CheckInstructionsAgainstScopesVisitor,
      typeof OfCheckInstructionsAgainstScopesVisitor,
      Pinned<CheckState>
    >(self, block, state, OfCheckInstructionsAgainstScopesVisitor);
  }

  static traverseBlock(
    self: CheckInstructionsAgainstScopesVisitor,
    block: Pinned<Vec<ReactiveStatement>>,
    state: Pinned<CheckState>,
  ): void {
    "use inline";
    return ReactiveFunctionVisitorTraverseBlock<
      CheckInstructionsAgainstScopesVisitor,
      typeof OfCheckInstructionsAgainstScopesVisitor,
      Pinned<CheckState>
    >(self, block, state, OfCheckInstructionsAgainstScopesVisitor);
  }

  static visitInstruction(
    self: CheckInstructionsAgainstScopesVisitor,
    instruction: Pinned<ReactiveInstruction>,
    state: Pinned<CheckState>,
  ): void {
    "use inline";
    return ReactiveFunctionVisitorVisitInstruction<CheckInstructionsAgainstScopesVisitor, CheckState>(
      self,
      instruction,
      state,
      reactiveFunctionVisitorTraverseInstruction_CheckInstructionsAgainstScopesVisitor2,
    );
  }

  static visitScope(
    checkInstructionsAgainstScopesVisitor: CheckInstructionsAgainstScopesVisitor,
    scope: Pinned<ReactiveScopeBlock>,
    state: Pinned<CheckState>,
  ): void {
    "use inline";
    return checkInstructionsAgainstScopesVisitor.visitScope(scope, state);
  }

  static visitPrunedScope(
    self: CheckInstructionsAgainstScopesVisitor,
    scope: Pinned<PrunedReactiveScopeBlock>,
    state: Pinned<CheckState>,
  ): void {
    "use inline";
    return ReactiveFunctionVisitorVisitPrunedScope<
      CheckInstructionsAgainstScopesVisitor,
      typeof OfCheckInstructionsAgainstScopesVisitor,
      Pinned<CheckState>
    >(self, scope, state, OfCheckInstructionsAgainstScopesVisitor);
  }

  static visitTerminal(
    self: CheckInstructionsAgainstScopesVisitor,
    stmt: Pinned<ReactiveTerminalStatement>,
    state: Pinned<CheckState>,
  ): void {
    "use inline";
    return ReactiveFunctionVisitorVisitTerminal<CheckInstructionsAgainstScopesVisitor, CheckState>(
      self,
      stmt,
      state,
      reactiveFunctionVisitorTraverseTerminal_CheckInstructionsAgainstScopesVisitor2,
    );
  }
}

// From src/react_compiler/reactive_scopes/assert_scope_instructions_within_scopes.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
