"use on demand";
"use among threads";
import { Ref } from "../../../rust/core.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import "../../model/rustc-hash.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import type { Environment } from "../hir/environment.ts";
import { type DeclarationId, type EvaluationOrder, OfDeclarationId, type Place } from "../hir/index.ts";
import {
  type PrunedReactiveScopeBlock,
  type ReactiveFunction,
  type ReactiveInstruction,
  type ReactiveScopeBlock,
  type ReactiveStatement,
  ReactiveStatementKind,
  type ReactiveTerminal,
  ReactiveTerminalKind,
  type ReactiveTerminalStatement,
  type ReactiveValue,
  ReactiveValueKind,
  withInitOfReactiveTerminal,
  withTestOfReactiveTerminal,
  withUpdateOfReactiveTerminal,
} from "../hir/reactive.ts";
import {
  ReactiveFunctionVisitorTraverseBlock,
  ReactiveFunctionVisitorTraverseInstruction,
  ReactiveFunctionVisitorTraversePrunedScope,
  ReactiveFunctionVisitorVisitBlock,
  ReactiveFunctionVisitorVisitPrunedScope,
  ReactiveFunctionVisitorVisitScope,
  ReactiveFunctionVisitorVisitTerminal,
  reactiveFunctionVisitorTraverseTerminal_PruneUnusedLvaluesVisitor2,
  reactiveFunctionVisitorTraverseValue_PruneUnusedLvaluesVisitor2,
  reactiveFunctionVisitorVisitBlock_PruneUnusedLvaluesVisitor2,
  visitReactiveFunction,
} from "./visitors.ts";

/**
 * Nulls out lvalues for unnamed temporaries that are never used.
 * TS: `pruneUnusedLValues`
 *
 * Uses ReactiveFunctionVisitor to collect unnamed lvalue DeclarationIds,
 * removing them when referenced as operands. After the visitor pass,
 * a second pass nulls out the remaining unused lvalues.
 *
 * This uses a two-phase approach because Rust's ReactiveFunctionVisitor
 * takes immutable references, so we cannot modify lvalues during the visit.
 * The TS version stores mutable instruction references and modifies them
 * after the visitor completes.
 */
export function pruneUnusedLvalues(func: Pinned<ReactiveFunction>, env: Pinned<Environment>): void {
  // Phase 1: Use ReactiveFunctionVisitor to identify unused unnamed lvalues.
  // When we see an unnamed lvalue on an instruction, we add its DeclarationId.
  // When we see a place reference (operand), we remove its DeclarationId.
  const visitor = new Visitor(env);
  const lvalues = pinned(HashSet.default2<DeclarationId, typeof OfDeclarationId>(OfDeclarationId));
  visitReactiveFunction(func, visitor, lvalues, reactiveFunctionVisitorVisitBlock_PruneUnusedLvaluesVisitor2);
  // Phase 2: Null out lvalues whose DeclarationId remains in the map.
  // In the TS, this is done by iterating the stored instruction references.
  // In Rust, we walk the tree to find instructions with matching DeclarationIds.
  if (lvalues.all.length !== 0) nullUnusedLvalues(func.body, env, lvalues);
}

/** TS: `class Visitor extends ReactiveFunctionVisitor<LValues>` */
export class Visitor implements Value {
  constructor(readonly env: Pinned<Environment>) {}

  reactiveFunctionVisitorEnv(): Pinned<Environment> {
    return this.env;
  }

  /** TS: `visitPlace(_id, place, state) { state.delete(place.identifier.declarationId) }` */
  visitPlace(id: EvaluationOrder, place: Pinned<Place>, state: Pinned<HashSet<DeclarationId, typeof OfDeclarationId>>): void {
    "use inline";
    const ident = this.env.identifiers.room[place.identifier];
    state.remove(ident.declarationId);
  }

  /**
   * TS: `visitInstruction(instruction, state)`
   * Calls traverseInstruction first (visits operands via visitPlace),
   * then checks if the lvalue is unnamed and adds to map.
   */
  visitInstruction(instruction: Pinned<ReactiveInstruction>, state: Pinned<HashSet<DeclarationId, typeof OfDeclarationId>>): void {
    "use inline";
    ReactiveFunctionVisitorTraverseInstruction(this, instruction, state, reactiveFunctionVisitorTraverseValue_PruneUnusedLvaluesVisitor2);
    const lv = instruction.lvalue;
    if (lv !== null) {
      const ident = this.env.identifiers.room[lv.identifier];
      if (ident.name === null) state.insert(ident.declarationId);
    }
  }
}

/**
 * Phase 2: Walk the tree and null out lvalues whose DeclarationId is unused.
 * This is necessary because Rust's visitor takes immutable references.
 */
function nullUnusedLvalues(
  block: Pinned<Vec<ReactiveStatement>>,
  env: Pinned<Environment>,
  unused: Pinned<HashSet<DeclarationId, typeof OfDeclarationId>>,
): void {
  if (!env.hasStack()) return;
  const all = block.all();
  for (let i = 0; i < all.length; i++) {
    const item = all[i];
    switch (item.kind) {
      case ReactiveStatementKind.Instruction: {
        const instr = item.value;
        nullUnusedInInstruction(instr, env, unused);
        break;
      }
      case ReactiveStatementKind.Scope: {
        const scope = item.value;
        nullUnusedLvalues(scope.instructions, env, unused);
        break;
      }
      case ReactiveStatementKind.PrunedScope: {
        const scope = item.value;
        nullUnusedLvalues(scope.instructions, env, unused);
        break;
      }
      case ReactiveStatementKind.Terminal: {
        const stmt = item.value;
        stmt.terminal = nullUnusedInTerminal(stmt.terminal, env, unused);
        break;
      }
    }
  }
}

function nullUnusedInInstruction(
  instr: Pinned<ReactiveInstruction>,
  env: Pinned<Environment>,
  unused: Pinned<HashSet<DeclarationId, typeof OfDeclarationId>>,
): void {
  const lv = instr.lvalue;
  if (lv !== null) {
    const ident = env.identifiers.room[lv.identifier];
    if (unused.has(ident.declarationId)) instr.lvalue = null as Pinned<Place> | null;
  }
  instr.value = nullUnusedInValue(instr.value, env, unused);
}

function nullUnusedInValue(
  value: ReactiveValue,
  env: Pinned<Environment>,
  unused: Pinned<HashSet<DeclarationId, typeof OfDeclarationId>>,
): ReactiveValue {
  if (!env.hasStack()) return value;
  switch (value.kind) {
    case ReactiveValueKind.SequenceExpression: {
      const { instructions, value: inner } = value;
      for (const instruction of instructions.all()) nullUnusedInInstruction(instruction, env, unused);
      inner.value = nullUnusedInValue(inner.value, env, unused);
      return value;
    }
    case ReactiveValueKind.LogicalExpression: {
      const { left, right } = value;
      left.value = nullUnusedInValue(left.value, env, unused);
      right.value = nullUnusedInValue(right.value, env, unused);
      return value;
    }
    case ReactiveValueKind.ConditionalExpression: {
      const { test, consequent, alternate } = value;
      test.value = nullUnusedInValue(test.value, env, unused);
      consequent.value = nullUnusedInValue(consequent.value, env, unused);
      alternate.value = nullUnusedInValue(alternate.value, env, unused);
      return value;
    }
    case ReactiveValueKind.OptionalExpression: {
      const inner = value.value;
      inner.value = nullUnusedInValue(inner.value, env, unused);
      return value;
    }
    case ReactiveValueKind.Instruction:
      return value;
  }
}

function nullUnusedInTerminal(
  terminal: ReactiveTerminal,
  env: Pinned<Environment>,
  unused: Pinned<HashSet<DeclarationId, typeof OfDeclarationId>>,
): ReactiveTerminal {
  const x = terminal;
  switch (x.kind) {
    case ReactiveTerminalKind.Break:
    case ReactiveTerminalKind.Continue:
    case ReactiveTerminalKind.Return:
    case ReactiveTerminalKind.Throw:
      return terminal;
    case ReactiveTerminalKind.For: {
      let init = x.init;
      let test = x.test;
      let update = x.update;
      const loopBlock = x.loopBlock;
      const ref = new Ref<ReactiveValue>(init);
      ref.value = nullUnusedInValue(ref.value, env, unused);
      init = ref.value;
      terminal = withInitOfReactiveTerminal(terminal, init);
      const ref2 = new Ref<ReactiveValue>(test);
      ref2.value = nullUnusedInValue(ref2.value, env, unused);
      test = ref2.value;
      terminal = withTestOfReactiveTerminal(terminal, test);
      nullUnusedLvalues(loopBlock, env, unused);
      const update2 = update;
      if (update2 !== null) {
        const ref = new Ref<ReactiveValue>(update!);
        ref.value = nullUnusedInValue(ref.value, env, unused);
        update = ref.value;
        terminal = withUpdateOfReactiveTerminal(terminal, update);
        return terminal;
      }
      return terminal;
    }
    case ReactiveTerminalKind.ForOf: {
      let init = x.init;
      let test = x.test;
      const loopBlock = x.loopBlock;
      const ref = new Ref<ReactiveValue>(init);
      ref.value = nullUnusedInValue(ref.value, env, unused);
      init = ref.value;
      terminal = withInitOfReactiveTerminal(terminal, init);
      const ref2 = new Ref<ReactiveValue>(test);
      ref2.value = nullUnusedInValue(ref2.value, env, unused);
      test = ref2.value;
      terminal = withTestOfReactiveTerminal(terminal, test);
      nullUnusedLvalues(loopBlock, env, unused);
      return terminal;
    }
    case ReactiveTerminalKind.ForIn: {
      let init = x.init;
      const loopBlock = x.loopBlock;
      const ref = new Ref<ReactiveValue>(init);
      ref.value = nullUnusedInValue(ref.value, env, unused);
      init = ref.value;
      terminal = withInitOfReactiveTerminal(terminal, init);
      nullUnusedLvalues(loopBlock, env, unused);
      return terminal;
    }
    case ReactiveTerminalKind.DoWhile: {
      const loopBlock = x.loopBlock;
      let test = x.test;
      nullUnusedLvalues(loopBlock, env, unused);
      const ref = new Ref<ReactiveValue>(test);
      ref.value = nullUnusedInValue(ref.value, env, unused);
      test = ref.value;
      terminal = withTestOfReactiveTerminal(terminal, test);
      return terminal;
    }
    case ReactiveTerminalKind.While: {
      let test = x.test;
      const loopBlock = x.loopBlock;
      const ref = new Ref<ReactiveValue>(test);
      ref.value = nullUnusedInValue(ref.value, env, unused);
      test = ref.value;
      terminal = withTestOfReactiveTerminal(terminal, test);
      nullUnusedLvalues(loopBlock, env, unused);
      return terminal;
    }
    case ReactiveTerminalKind.If: {
      const consequent = x.consequent;
      const alternate = x.alternate;
      nullUnusedLvalues(consequent, env, unused);
      if (alternate !== null) {
        nullUnusedLvalues(alternate, env, unused);
        return terminal;
      }
      return terminal;
    }
    case ReactiveTerminalKind.Switch:
      for (const case2 of x.cases.all()) {
        const block = case2.block;
        if (block !== null) nullUnusedLvalues(block, env, unused);
      }
      return terminal;
    case ReactiveTerminalKind.Label:
      nullUnusedLvalues(x.block, env, unused);
      return terminal;
    case ReactiveTerminalKind.Try: {
      const { block, handler } = x;
      nullUnusedLvalues(block, env, unused);
      nullUnusedLvalues(handler, env, unused);
      return terminal;
    }
  }
}

export class OfPruneUnusedLvaluesVisitor {
  static traversePrunedScope(
    self: Visitor,
    scope: Pinned<PrunedReactiveScopeBlock>,
    state: Pinned<HashSet<DeclarationId, typeof OfDeclarationId>>,
  ): void {
    "use inline";
    return ReactiveFunctionVisitorTraversePrunedScope<
      Visitor,
      typeof OfPruneUnusedLvaluesVisitor,
      Pinned<HashSet<DeclarationId, typeof OfDeclarationId>>
    >(self, scope, state, OfPruneUnusedLvaluesVisitor);
  }

  static visitBlock(
    self: Visitor,
    block: Pinned<Vec<ReactiveStatement>>,
    state: Pinned<HashSet<DeclarationId, typeof OfDeclarationId>>,
  ): void {
    "use inline";
    return ReactiveFunctionVisitorVisitBlock<
      Visitor,
      typeof OfPruneUnusedLvaluesVisitor,
      Pinned<HashSet<DeclarationId, typeof OfDeclarationId>>
    >(self, block, state, OfPruneUnusedLvaluesVisitor);
  }

  static traverseBlock(
    self: Visitor,
    block: Pinned<Vec<ReactiveStatement>>,
    state: Pinned<HashSet<DeclarationId, typeof OfDeclarationId>>,
  ): void {
    "use inline";
    return ReactiveFunctionVisitorTraverseBlock<
      Visitor,
      typeof OfPruneUnusedLvaluesVisitor,
      Pinned<HashSet<DeclarationId, typeof OfDeclarationId>>
    >(self, block, state, OfPruneUnusedLvaluesVisitor);
  }

  static visitInstruction(
    pruneUnusedLvaluesVisitor: Visitor,
    instruction: Pinned<ReactiveInstruction>,
    state: Pinned<HashSet<DeclarationId, typeof OfDeclarationId>>,
  ): void {
    "use inline";
    return pruneUnusedLvaluesVisitor.visitInstruction(instruction, state);
  }

  static visitScope(self: Visitor, scope: Pinned<ReactiveScopeBlock>, state: Pinned<HashSet<DeclarationId, typeof OfDeclarationId>>): void {
    "use inline";
    return ReactiveFunctionVisitorVisitScope<Visitor, HashSet<DeclarationId, typeof OfDeclarationId>>(
      self,
      scope,
      state,
      reactiveFunctionVisitorVisitBlock_PruneUnusedLvaluesVisitor2,
    );
  }

  static visitPrunedScope(
    self: Visitor,
    scope: Pinned<PrunedReactiveScopeBlock>,
    state: Pinned<HashSet<DeclarationId, typeof OfDeclarationId>>,
  ): void {
    "use inline";
    return ReactiveFunctionVisitorVisitPrunedScope<
      Visitor,
      typeof OfPruneUnusedLvaluesVisitor,
      Pinned<HashSet<DeclarationId, typeof OfDeclarationId>>
    >(self, scope, state, OfPruneUnusedLvaluesVisitor);
  }

  static visitTerminal(
    self: Visitor,
    stmt: Pinned<ReactiveTerminalStatement>,
    state: Pinned<HashSet<DeclarationId, typeof OfDeclarationId>>,
  ): void {
    "use inline";
    return ReactiveFunctionVisitorVisitTerminal<Visitor, HashSet<DeclarationId, typeof OfDeclarationId>>(
      self,
      stmt,
      state,
      reactiveFunctionVisitorTraverseTerminal_PruneUnusedLvaluesVisitor2,
    );
  }
}

// From src/react_compiler/reactive_scopes/prune_unused_lvalues.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
