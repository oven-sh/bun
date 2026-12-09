"use on demand";
"use among threads";
import { Vec, pinned } from "../../../rust/vec.ts";
import "../../model/rustc-hash.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { invariant } from "../diagnostics/index.ts";
import type { Environment } from "../hir/environment.ts";
import { type BlockId, OfBlockId } from "../hir/index.ts";
import {
  type PrunedReactiveScopeBlock,
  type ReactiveFunction,
  type ReactiveInstruction,
  type ReactiveScopeBlock,
  type ReactiveStatement,
  ReactiveTerminalKind,
  type ReactiveTerminalStatement,
} from "../hir/reactive.ts";
import {
  ReactiveFunctionVisitorTraverseBlock,
  ReactiveFunctionVisitorTraversePrunedScope,
  ReactiveFunctionVisitorVisitBlock,
  ReactiveFunctionVisitorVisitInstruction,
  ReactiveFunctionVisitorVisitPrunedScope,
  ReactiveFunctionVisitorVisitScope,
  reactiveFunctionVisitorTraverseInstruction_AssertWellFormedBreakTargetsVisitor2,
  reactiveFunctionVisitorVisitBlock_AssertWellFormedBreakTargetsVisitor2,
  visitReactiveFunction,
} from "./visitors.ts";

/** Assert that all break/continue targets reference existent labels. */
export function assertWellFormedBreakTargets(func: Pinned<ReactiveFunction>, env: Pinned<Environment>): void {
  const visitor = pinned(new Visitor(env, true));
  const state = pinned(HashSet.default2<BlockId, typeof OfBlockId>(OfBlockId));
  visitReactiveFunction(func, visitor, state, reactiveFunctionVisitorVisitBlock_AssertWellFormedBreakTargetsVisitor2);
  invariant(visitor.isWellFormed, "Unexpected break/continue to invalid label");
}

export class Visitor implements Value {
  constructor(
    public env: Pinned<Environment>,
    public isWellFormed: boolean,
  ) {}

  reactiveFunctionVisitorEnv(this: Pinned<Visitor>): Pinned<Environment> {
    return this.env;
  }

  visitTerminal(
    this: Pinned<Visitor>,
    stmt: Pinned<ReactiveTerminalStatement>,
    seenLabels: Pinned<HashSet<BlockId, typeof OfBlockId>>,
  ): void {
    const label = stmt.label;
    if (label !== null) seenLabels.insert(label.id);
    const terminal = stmt.terminal;
    if (terminal.kind === ReactiveTerminalKind.Break || terminal.kind === ReactiveTerminalKind.Continue) {
      const target = terminal.target;
      if (!seenLabels.has(target)) {
        this.isWellFormed = false;
        // Note: intentionally NOT calling self.traverse_terminal() here,
        // matching TS behavior where visitTerminal override does not call traverseTerminal.
        // Recursion into child blocks happens via traverseBlock→visitTerminal for nested blocks.
        // The TS visitor only checks break/continue at the block level, not terminal child blocks.
        return;
      }
    }
  }
}

export class OfAssertWellFormedBreakTargetsVisitor {
  static traversePrunedScope(
    self: Pinned<Visitor>,
    scope: Pinned<PrunedReactiveScopeBlock>,
    state: Pinned<HashSet<BlockId, typeof OfBlockId>>,
  ): void {
    "use inline";
    return ReactiveFunctionVisitorTraversePrunedScope<
      Pinned<Visitor>,
      typeof OfAssertWellFormedBreakTargetsVisitor,
      Pinned<HashSet<BlockId, typeof OfBlockId>>
    >(self, scope, state, OfAssertWellFormedBreakTargetsVisitor);
  }

  static visitBlock(self: Pinned<Visitor>, block: Pinned<Vec<ReactiveStatement>>, state: Pinned<HashSet<BlockId, typeof OfBlockId>>): void {
    "use inline";
    return ReactiveFunctionVisitorVisitBlock<
      Pinned<Visitor>,
      typeof OfAssertWellFormedBreakTargetsVisitor,
      Pinned<HashSet<BlockId, typeof OfBlockId>>
    >(self, block, state, OfAssertWellFormedBreakTargetsVisitor);
  }

  static traverseBlock(
    self: Pinned<Visitor>,
    block: Pinned<Vec<ReactiveStatement>>,
    state: Pinned<HashSet<BlockId, typeof OfBlockId>>,
  ): void {
    "use inline";
    return ReactiveFunctionVisitorTraverseBlock<
      Pinned<Visitor>,
      typeof OfAssertWellFormedBreakTargetsVisitor,
      Pinned<HashSet<BlockId, typeof OfBlockId>>
    >(self, block, state, OfAssertWellFormedBreakTargetsVisitor);
  }

  static visitInstruction(
    self: Pinned<Visitor>,
    instruction: Pinned<ReactiveInstruction>,
    state: Pinned<HashSet<BlockId, typeof OfBlockId>>,
  ): void {
    "use inline";
    return ReactiveFunctionVisitorVisitInstruction<Pinned<Visitor>, HashSet<BlockId, typeof OfBlockId>>(
      self,
      instruction,
      state,
      reactiveFunctionVisitorTraverseInstruction_AssertWellFormedBreakTargetsVisitor2,
    );
  }

  static visitScope(self: Pinned<Visitor>, scope: Pinned<ReactiveScopeBlock>, state: Pinned<HashSet<BlockId, typeof OfBlockId>>): void {
    "use inline";
    return ReactiveFunctionVisitorVisitScope<Pinned<Visitor>, HashSet<BlockId, typeof OfBlockId>>(
      self,
      scope,
      state,
      reactiveFunctionVisitorVisitBlock_AssertWellFormedBreakTargetsVisitor2,
    );
  }

  static visitPrunedScope(
    self: Pinned<Visitor>,
    scope: Pinned<PrunedReactiveScopeBlock>,
    state: Pinned<HashSet<BlockId, typeof OfBlockId>>,
  ): void {
    "use inline";
    return ReactiveFunctionVisitorVisitPrunedScope<
      Pinned<Visitor>,
      typeof OfAssertWellFormedBreakTargetsVisitor,
      Pinned<HashSet<BlockId, typeof OfBlockId>>
    >(self, scope, state, OfAssertWellFormedBreakTargetsVisitor);
  }

  static visitTerminal(
    assertWellFormedBreakTargetsVisitor: Pinned<Visitor>,
    stmt: Pinned<ReactiveTerminalStatement>,
    seenLabels: Pinned<HashSet<BlockId, typeof OfBlockId>>,
  ): void {
    "use inline";
    return assertWellFormedBreakTargetsVisitor.visitTerminal(stmt, seenLabels);
  }
}

// From src/react_compiler/reactive_scopes/assert_well_formed_break_targets.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
