"use on demand";
"use among threads";
import { Ref, unreachable } from "../../../rust/core.ts";
import { recordsMade, recordsOver } from "../../../rust/records.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ownVisitBlock, ownVisitInstruction, ownVisitValue } from "../../common/traits.ts";
import type { HashSet } from "../../model/std/collections/hash/set.ts";
import { type CountMemoBlockState, type CountMemoBlockVisitor, OfCountMemoBlockVisitor } from "../codegen.ts";
import { CompilerError, ThrownCompilerError } from "../diagnostics/index.ts";
import type { Environment } from "../hir/environment.ts";
import type { IdBitSet, IdMap } from "../hir/id-map.ts";
import {
  type BlockId,
  type DeclarationId,
  type EvaluationOrder,
  type IdentifierId,
  type InstructionValue,
  InstructionValueKind,
  type OfBlockId,
  type OfDeclarationId,
  type OfScopeId,
  type Place,
  type ScopeId,
} from "../hir/index.ts";
import {
  type PrunedReactiveScopeBlock,
  type ReactiveFunction,
  ReactiveInstruction,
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
import { type PlaceIter, operands, valueLvalues } from "../hir/visitors.ts";
import { nestedTooDeeply } from "../lowering/index.ts";
import {
  type CheckInstructionsAgainstScopesVisitor,
  type CheckState,
  type FindAllScopesVisitor,
  OfCheckInstructionsAgainstScopesVisitor,
  OfFindAllScopesVisitor,
} from "./assert-scope-instructions-within-scopes.ts";
import {
  OfAssertWellFormedBreakTargetsVisitor,
  type Visitor as ReactiveScopesAssertWellFormedBreakTargetsVisitor,
} from "./assert-well-formed-break-targets.ts";
import { type FindLastUsageVisitor, OfFindLastUsageVisitor } from "./merge-reactive-scopes-that-invalidate-together.ts";
import { type CollectDependenciesVisitor, type CollectState, OfCollectDependenciesVisitor } from "./prune-non-escaping-scopes.ts";
import { type CollectVisitor, OfCollectVisitor } from "./prune-non-reactive-dependencies.ts";
import { OfPruneUnusedLvaluesVisitor, type Visitor as ReactiveScopesPruneUnusedLvaluesVisitor } from "./prune-unused-lvalues.ts";
import type { Scopes, Visitor as ReactiveScopesRenameVariablesVisitor } from "./rename-variables.ts";
import { type CollectReferencedLabels, OfCollectReferencedLabels } from "./stabilize-block-ids.ts";

function reactiveFunctionTransformVisitInstruction<T extends ReactiveFunctionTransform<State>, State>(
  self: T,
  instruction: Pinned<ReactiveInstruction>,
  state: State,
): void {
  "use inline";
  if ("visitInstruction" in self) return self.visitInstruction!(instruction, state);
  return ReactiveFunctionTransformVisitInstruction(self, instruction, state);
}

type ReactiveFunctionTransform<State> = object & {
  visitInstruction?(instruction: Pinned<ReactiveInstruction>, state: State): void;
  visitPlace?(id: EvaluationOrder, place: Pinned<Place>, state: State): void;
  visitBlock?(block: Pinned<Vec<ReactiveStatement>>, state: State): void;
  visitTerminal?(stmt: Pinned<ReactiveTerminalStatement>, state: State): void;
  visitScope?(scope: Pinned<ReactiveScopeBlock>, state: State): void;
  transformInstruction?(instruction: Pinned<ReactiveInstruction>, state: State): Transformed;
  transformScope?(scope: Pinned<ReactiveScopeBlock>, state: State): Transformed;
  transformTerminal?(stmt: Pinned<ReactiveTerminalStatement>, state: State): Transformed;
} & { reactiveFunctionTransformEnv(): Pinned<Environment> };

function reactiveFunctionTransformVisitPlace<T extends ReactiveFunctionTransform<State>, State>(
  self: T,
  id: EvaluationOrder,
  place: Pinned<Place>,
  state: State,
): void {
  "use inline";
  if ("visitPlace" in self) return self.visitPlace!(id, place, state);
  return visitPlace(self, id, place, state);
}

function reactiveFunctionTransformVisitBlock<T extends ReactiveFunctionTransform<State>, State>(
  self: T,
  block: Pinned<Vec<ReactiveStatement>>,
  state: State,
): void {
  "use inline";
  if ("visitBlock" in self) return self.visitBlock!(block, state);
  return ReactiveFunctionTransformVisitBlock(self, block, state);
}

function reactiveFunctionTransformVisitTerminal<T extends ReactiveFunctionTransform<State>, State>(
  self: T,
  stmt: Pinned<ReactiveTerminalStatement>,
  state: State,
): void {
  "use inline";
  if ("visitTerminal" in self) return self.visitTerminal!(stmt, state);
  return ReactiveFunctionTransformVisitTerminal(self, stmt, state);
}

function reactiveFunctionTransformVisitScope<T extends ReactiveFunctionTransform<State>, State>(
  self: T,
  scope: Pinned<ReactiveScopeBlock>,
  state: State,
): void {
  "use inline";
  if ("visitScope" in self) return self.visitScope!(scope, state);
  return ReactiveFunctionTransformVisitScope(self, scope, state);
}

function reactiveFunctionTransformTransformInstruction<T extends ReactiveFunctionTransform<State>, State>(
  self: T,
  instruction: Pinned<ReactiveInstruction>,
  state: State,
): Transformed {
  "use inline";
  if ("transformInstruction" in self) return self.transformInstruction!(instruction, state);
  return transformInstruction(self, instruction, state);
}

function reactiveFunctionTransformTransformScope<T extends ReactiveFunctionTransform<State>, State>(
  self: T,
  scope: Pinned<ReactiveScopeBlock>,
  state: State,
): Transformed {
  "use inline";
  if ("transformScope" in self) return self.transformScope!(scope, state);
  return transformScope(self, scope, state);
}

function reactiveFunctionTransformTransformTerminal<T extends ReactiveFunctionTransform<State>, State>(
  self: T,
  stmt: Pinned<ReactiveTerminalStatement>,
  state: State,
): Transformed {
  "use inline";
  if ("transformTerminal" in self) return self.transformTerminal!(stmt, state);
  return transformTerminal(self, stmt, state);
}

export function ReactiveFunctionVisitorVisitValue<Self, U>(
  self: Self,
  id: EvaluationOrder,
  value: ReactiveValue,
  state: U,
  traverseValue: (self: Self, id: EvaluationOrder, value: ReactiveValue, state: U) => void,
): void {
  traverseValue(self, id, value, state);
}

function ReactiveFunctionVisitorTraverseValue<Self extends { reactiveFunctionVisitorEnv(): Pinned<Environment> }, U>(
  self: Self,
  id: EvaluationOrder,
  value: ReactiveValue,
  state: U,
  visitInstructionSelf: (self: Self, instruction: Pinned<ReactiveInstruction>, state: U) => void,
): void {
  if (!self.reactiveFunctionVisitorEnv().hasStack()) return;
  switch (value.kind) {
    case ReactiveValueKind.OptionalExpression: {
      const inner = value.value;
      ReactiveFunctionVisitorVisitValue<Self, U>(self, id, inner.value, state, (self, id, value, state) =>
        ReactiveFunctionVisitorTraverseValue<Self, U>(self, id, value, state, visitInstructionSelf),
      );
      return;
    }
    case ReactiveValueKind.LogicalExpression: {
      const { left, right } = value;
      ReactiveFunctionVisitorVisitValue<Self, U>(self, id, left.value, state, (self, id, value, state) =>
        ReactiveFunctionVisitorTraverseValue<Self, U>(self, id, value, state, visitInstructionSelf),
      );
      ReactiveFunctionVisitorVisitValue<Self, U>(self, id, right.value, state, (self, id, value, state) =>
        ReactiveFunctionVisitorTraverseValue<Self, U>(self, id, value, state, visitInstructionSelf),
      );
      return;
    }
    case ReactiveValueKind.ConditionalExpression: {
      const { test, consequent, alternate } = value;
      ReactiveFunctionVisitorVisitValue<Self, U>(self, id, test.value, state, (self, id, value, state) =>
        ReactiveFunctionVisitorTraverseValue<Self, U>(self, id, value, state, visitInstructionSelf),
      );
      ReactiveFunctionVisitorVisitValue<Self, U>(self, id, consequent.value, state, (self, id, value, state) =>
        ReactiveFunctionVisitorTraverseValue<Self, U>(self, id, value, state, visitInstructionSelf),
      );
      ReactiveFunctionVisitorVisitValue<Self, U>(self, id, alternate.value, state, (self, id, value, state) =>
        ReactiveFunctionVisitorTraverseValue<Self, U>(self, id, value, state, visitInstructionSelf),
      );
      return;
    }
    case ReactiveValueKind.SequenceExpression: {
      const { instructions, id: seqId, value: inner } = value;
      for (const instruction of instructions.all()) visitInstructionSelf(self, instruction, state);
      ReactiveFunctionVisitorVisitValue<Self, U>(self, seqId, inner.value, state, (self, id, value, state) =>
        ReactiveFunctionVisitorTraverseValue<Self, U>(self, id, value, state, visitInstructionSelf),
      );
      return;
    }
    case ReactiveValueKind.Instruction: {
      const instrValue = value.value;
      const iterator = pinned(operands(instrValue, self.reactiveFunctionVisitorEnv().functions.all()));
      for (;;) {
        const place = iterator.next();
        if (place === null) break;
      }
      return;
    }
  }
  unreachable();
}

export function traverseValue2<
  Self extends {
    reactiveFunctionVisitorEnv(): Pinned<Environment>;
    visitPlace(id: EvaluationOrder, place: Pinned<Place>, state: Pinned<U>): void;
  },
  U,
>(
  self: Self,
  id: EvaluationOrder,
  value: ReactiveValue,
  state: Pinned<U>,
  visitValue: (self: Self, id: EvaluationOrder, value: ReactiveValue, state: Pinned<U>) => void,
  visitInstructionSelf: (self: Self, instruction: Pinned<ReactiveInstruction>, state: Pinned<U>) => void,
): void {
  if (!self.reactiveFunctionVisitorEnv().hasStack()) return;
  switch (value.kind) {
    case ReactiveValueKind.OptionalExpression: {
      const inner = value.value;
      visitValue(self, id, inner.value, state);
      return;
    }
    case ReactiveValueKind.LogicalExpression: {
      const { left, right } = value;
      visitValue(self, id, left.value, state);
      visitValue(self, id, right.value, state);
      return;
    }
    case ReactiveValueKind.ConditionalExpression: {
      const { test, consequent, alternate } = value;
      visitValue(self, id, test.value, state);
      visitValue(self, id, consequent.value, state);
      visitValue(self, id, alternate.value, state);
      return;
    }
    case ReactiveValueKind.SequenceExpression: {
      const { instructions, id: seqId, value: inner } = value;
      for (const instruction of instructions.all()) visitInstructionSelf(self, instruction, state);
      visitValue(self, seqId, inner.value, state);
      return;
    }
    case ReactiveValueKind.Instruction: {
      const instrValue = value.value;
      const iterator = pinned(operands(instrValue, self.reactiveFunctionVisitorEnv().functions.all()));
      for (let place = iterator.next(); place !== null; place = iterator.next()) self.visitPlace(id, place, state);
      return;
    }
  }
}

export function ReactiveFunctionVisitorVisitInstruction<Self, U>(
  self: Self,
  instruction: Pinned<ReactiveInstruction>,
  state: Pinned<U>,
  traverseInstruction: (self: Self, instruction: Pinned<ReactiveInstruction>, state: Pinned<U>) => void,
): void {
  traverseInstruction(self, instruction, state);
}

export function ReactiveFunctionVisitorTraverseInstruction<Self, U>(
  self: Self,
  instruction: Pinned<ReactiveInstruction>,
  state: Pinned<U>,
  traverseValue: (self: Self, id: EvaluationOrder, value: ReactiveValue, state: Pinned<U>) => void,
): void {
  // Visit instruction-level lvalue
  if (instruction.lvalue !== null) {
  }
  // Visit value-level lvalues (TS: eachInstructionValueLValue)
  const x = instruction.value;
  if (x.kind === ReactiveValueKind.Instruction) {
    const iterator = pinned(valueLvalues(x.value));
    for (;;) {
      const place = iterator.next();
      if (place === null) break;
    }
  }
  ReactiveFunctionVisitorVisitValue<Self, Pinned<U>>(self, instruction.id, instruction.value, state, traverseValue);
}

function traverseInstruction2<Self extends { visitLvalue(id: EvaluationOrder, lvalue: Pinned<Place>, state: Pinned<U>): void }, U>(
  self: Self,
  instruction: Pinned<ReactiveInstruction>,
  state: Pinned<U>,
  visitValue: (self: Self, id: EvaluationOrder, value: ReactiveValue, state: Pinned<U>) => void,
): void {
  // Visit instruction-level lvalue
  const lvalue = instruction.lvalue;
  if (lvalue !== null) self.visitLvalue(instruction.id, lvalue, state);
  // Visit value-level lvalues (TS: eachInstructionValueLValue)
  const x = instruction.value;
  if (x.kind === ReactiveValueKind.Instruction) {
    const iterator = pinned(valueLvalues(x.value));
    for (let place = iterator.next(); place !== null; place = iterator.next()) self.visitLvalue(instruction.id, place, state);
  }
  visitValue(self, instruction.id, instruction.value, state);
}

export function ReactiveFunctionVisitorVisitTerminal<Self, U>(
  self: Self,
  stmt: Pinned<ReactiveTerminalStatement>,
  state: Pinned<U>,
  traverseTerminal: (self: Self, stmt: Pinned<ReactiveTerminalStatement>, state: Pinned<U>) => void,
): void {
  traverseTerminal(self, stmt, state);
}

function ReactiveFunctionVisitorTraverseTerminal<
  Self extends { visitPlace(id: EvaluationOrder, place: Pinned<Place>, state: Pinned<U>): void },
  U,
>(
  self: Self,
  stmt: Pinned<ReactiveTerminalStatement>,
  state: Pinned<U>,
  visitValue: (self: Self, id: EvaluationOrder, value: ReactiveValue, state: Pinned<U>) => void,
  visitBlockSelf: (self: Self, block: Pinned<Vec<ReactiveStatement>>, state: Pinned<U>) => void,
): void {
  const terminal = stmt.terminal;
  switch (terminal.kind) {
    case ReactiveTerminalKind.Break:
    case ReactiveTerminalKind.Continue:
      return;
    case ReactiveTerminalKind.Return: {
      const value = terminal.value;
      self.visitPlace(terminal.id, value, state);
      return;
    }
    case ReactiveTerminalKind.Throw: {
      const value = terminal.value;
      self.visitPlace(terminal.id, value, state);
      return;
    }
    case ReactiveTerminalKind.For: {
      const { init, test, update, loopBlock, id } = terminal;
      visitValue(self, id, init, state);
      visitValue(self, id, test, state);
      visitBlockSelf(self, loopBlock, state);
      if (update !== null) {
        visitValue(self, id, update, state);
        return;
      }
      return;
    }
    case ReactiveTerminalKind.ForOf: {
      const { init, test, loopBlock, id } = terminal;
      visitValue(self, id, init, state);
      visitValue(self, id, test, state);
      visitBlockSelf(self, loopBlock, state);
      return;
    }
    case ReactiveTerminalKind.ForIn: {
      const { init, loopBlock } = terminal;
      visitValue(self, terminal.id, init, state);
      visitBlockSelf(self, loopBlock, state);
      return;
    }
    case ReactiveTerminalKind.DoWhile: {
      const { loopBlock, test, id } = terminal;
      visitBlockSelf(self, loopBlock, state);
      visitValue(self, id, test, state);
      return;
    }
    case ReactiveTerminalKind.While: {
      const { test, loopBlock } = terminal;
      visitValue(self, terminal.id, test, state);
      visitBlockSelf(self, loopBlock, state);
      return;
    }
    case ReactiveTerminalKind.If: {
      const { test, consequent, alternate } = terminal;
      self.visitPlace(terminal.id, test, state);
      visitBlockSelf(self, consequent, state);
      if (alternate !== null) {
        visitBlockSelf(self, alternate, state);
        return;
      }
      return;
    }
    case ReactiveTerminalKind.Switch: {
      const { test, cases, id } = terminal;
      self.visitPlace(id, test, state);
      for (const case2 of cases.all()) {
        const t = case2.test;
        if (t !== null) self.visitPlace(id, t, state);
        const block = case2.block;
        if (block !== null) visitBlockSelf(self, block, state);
      }
      return;
    }
    case ReactiveTerminalKind.Label:
      visitBlockSelf(self, terminal.block, state);
      return;
    case ReactiveTerminalKind.Try: {
      const { block, handlerBinding, handler, id } = terminal;
      visitBlockSelf(self, block, state);
      if (handlerBinding !== null) self.visitPlace(id, handlerBinding, state);
      visitBlockSelf(self, handler, state);
      return;
    }
  }
}

export function traverseTerminal2<
  Self,
  OfSelf extends {
    visitValue(self: Self, id: EvaluationOrder, value2: ReactiveValue, state: U): void;
    visitBlock(self: Self, block: Pinned<Vec<ReactiveStatement>>, state: U): void;
  },
  U,
>(self: Self, stmt: Pinned<ReactiveTerminalStatement>, state: U, ofSelf: OfSelf): void {
  const terminal = stmt.terminal;
  switch (terminal.kind) {
    case ReactiveTerminalKind.Break:
    case ReactiveTerminalKind.Continue:
    case ReactiveTerminalKind.Return:
    case ReactiveTerminalKind.Throw:
      return;
    case ReactiveTerminalKind.For: {
      const { init, test, update, loopBlock, id } = terminal;
      ofSelf.visitValue(self, id, init, state);
      ofSelf.visitValue(self, id, test, state);
      ofSelf.visitBlock(self, loopBlock, state);
      if (update !== null) {
        ofSelf.visitValue(self, id, update, state);
        return;
      }
      return;
    }
    case ReactiveTerminalKind.ForOf: {
      const { init, test, loopBlock, id } = terminal;
      ofSelf.visitValue(self, id, init, state);
      ofSelf.visitValue(self, id, test, state);
      ofSelf.visitBlock(self, loopBlock, state);
      return;
    }
    case ReactiveTerminalKind.ForIn: {
      const { init, loopBlock } = terminal;
      ofSelf.visitValue(self, terminal.id, init, state);
      ofSelf.visitBlock(self, loopBlock, state);
      return;
    }
    case ReactiveTerminalKind.DoWhile: {
      const { loopBlock, test, id } = terminal;
      ofSelf.visitBlock(self, loopBlock, state);
      ofSelf.visitValue(self, id, test, state);
      return;
    }
    case ReactiveTerminalKind.While: {
      const { test, loopBlock } = terminal;
      ofSelf.visitValue(self, terminal.id, test, state);
      ofSelf.visitBlock(self, loopBlock, state);
      return;
    }
    case ReactiveTerminalKind.If: {
      const { consequent, alternate } = terminal;
      ofSelf.visitBlock(self, consequent, state);
      if (alternate !== null) {
        ofSelf.visitBlock(self, alternate, state);
        return;
      }
      return;
    }
    case ReactiveTerminalKind.Switch:
      for (const case2 of terminal.cases.all()) {
        if (case2.test !== null) {
        }
        const block = case2.block;
        if (block !== null) ofSelf.visitBlock(self, block, state);
      }
      return;
    case ReactiveTerminalKind.Label:
      ofSelf.visitBlock(self, terminal.block, state);
      return;
    case ReactiveTerminalKind.Try: {
      const { block, handlerBinding, handler } = terminal;
      ofSelf.visitBlock(self, block, state);
      ofSelf.visitBlock(self, handler, state);
      return;
    }
  }
}

export function ReactiveFunctionVisitorVisitScope<Self, U>(
  self: Self,
  scope: Pinned<ReactiveScopeBlock>,
  state: Pinned<U>,
  visitBlockSelf: (self: Self, block: Pinned<Vec<ReactiveStatement>>, state: Pinned<U>) => void,
): void {
  ReactiveFunctionVisitorTraverseScope<Self, Pinned<U>>(self, scope, state, visitBlockSelf);
}

export function ReactiveFunctionVisitorTraverseScope<Self, U>(
  self: Self,
  scope: Pinned<ReactiveScopeBlock>,
  state: U,
  visitBlockSelf: (self: Self, block: Pinned<Vec<ReactiveStatement>>, state: U) => void,
): void {
  visitBlockSelf(self, scope.instructions, state);
}

export function ReactiveFunctionVisitorVisitPrunedScope<
  Self,
  OfSelf extends { traversePrunedScope(self: Self, scope: Pinned<PrunedReactiveScopeBlock>, state: U): void },
  U,
>(self: Self, scope: Pinned<PrunedReactiveScopeBlock>, state: U, ofSelf: OfSelf): void {
  ofSelf.traversePrunedScope(self, scope, state);
}

export function ReactiveFunctionVisitorTraversePrunedScope<
  Self,
  OfSelf extends { visitBlock(self: Self, block: Pinned<Vec<ReactiveStatement>>, state: U): void },
  U,
>(self: Self, scope: Pinned<PrunedReactiveScopeBlock>, state: U, ofSelf: OfSelf): void {
  ofSelf.visitBlock(self, scope.instructions, state);
}

export function ReactiveFunctionVisitorVisitBlock<
  Self,
  OfSelf extends { traverseBlock(self: Self, block: Pinned<Vec<ReactiveStatement>>, state: U): void },
  U,
>(self: Self, block: Pinned<Vec<ReactiveStatement>>, state: U, ofSelf: OfSelf): void {
  ofSelf.traverseBlock(self, block, state);
}

export function ReactiveFunctionVisitorTraverseBlock<
  Self extends { reactiveFunctionVisitorEnv(): Pinned<Environment> },
  OfSelf extends {
    visitInstruction(self: Self, instruction: Pinned<ReactiveInstruction>, state: U): void;
    visitScope(self: Self, scope: Pinned<ReactiveScopeBlock>, state: U): void;
    visitPrunedScope(self: Self, scope: Pinned<PrunedReactiveScopeBlock>, state: U): void;
    visitTerminal(assertWellFormedBreakTargetsVisitor: Self, stmt: Pinned<ReactiveTerminalStatement>, seenLabels: U): void;
  },
  U,
>(self: Self, block: Pinned<Vec<ReactiveStatement>>, state: U, ofSelf: OfSelf): void {
  if (!self.reactiveFunctionVisitorEnv().hasStack()) return;
  for (const stmt of block.all()) {
    switch (stmt.kind) {
      case ReactiveStatementKind.Instruction: {
        const instr = stmt.value;
        ofSelf.visitInstruction(self, instr, state);
        break;
      }
      case ReactiveStatementKind.Scope: {
        const scope = stmt.value;
        ofSelf.visitScope(self, scope, state);
        break;
      }
      case ReactiveStatementKind.PrunedScope: {
        const scope = stmt.value;
        ofSelf.visitPrunedScope(self, scope, state);
        break;
      }
      case ReactiveStatementKind.Terminal: {
        const terminal = stmt.value;
        ofSelf.visitTerminal(self, terminal, state);
        break;
      }
    }
  }
}

/**
 * Entry point for visiting a reactive function.
 * TS: `visitReactiveFunction`
 */
export function visitReactiveFunction<V, U>(
  func: Pinned<ReactiveFunction>,
  visitor: V,
  state: U,
  visitBlockV: (self: V, block: Pinned<Vec<ReactiveStatement>>, state: U) => void,
): void {
  visitBlockV(visitor, func.body, state);
}

/**
 * Result of transforming a ReactiveStatement.
 * TS: `Transformed<T>`
 */
export const enum TransformedKind {
  Keep,
  Remove,
  Replace,
  ReplaceMany,
}
export type Transformed =
  | { readonly kind: TransformedKind.Keep }
  | { readonly kind: TransformedKind.Remove }
  | { readonly kind: TransformedKind.Replace; readonly value: ReactiveStatement }
  | { readonly kind: TransformedKind.ReplaceMany; readonly value: Pinned<Vec<ReactiveStatement>> };

function visitId<Self, U>(self: Self, id: EvaluationOrder, state: U): void {
  "use inline";
}

function visitPlace<Self, U>(self: Self, id: EvaluationOrder, place: Pinned<Place>, state: U): void {
  "use inline";
}

function visitLvalue<Self, U>(self: Self, id: EvaluationOrder, lvalue: Pinned<Place>, state: U): void {
  "use inline";
}

function ReactiveFunctionTransformVisitValue<
  Self extends { reactiveFunctionTransformEnv(): Pinned<Environment> } & ReactiveFunctionTransform<U>,
  U,
>(self: Self, id: EvaluationOrder, value: Ref<ReactiveValue>, state: U): void {
  ReactiveFunctionTransformTraverseValue<Self, U>(self, id, value, state);
}

function ReactiveFunctionTransformTraverseValue<
  Self extends { reactiveFunctionTransformEnv(): Pinned<Environment> } & ReactiveFunctionTransform<U>,
  U,
>(self: Self, id: EvaluationOrder, value: Ref<ReactiveValue>, state: U): void {
  if (!self.reactiveFunctionTransformEnv().hasStack()) throw new ThrownCompilerError(CompilerError.from(nestedTooDeeply()));
  const x = value.value;
  switch (x.kind) {
    case ReactiveValueKind.OptionalExpression: {
      const inner = x.value;
      transformValue(self, id, inner, state);
      break;
    }
    case ReactiveValueKind.LogicalExpression: {
      const { left, right } = x;
      transformValue(self, id, left, state);
      transformValue(self, id, right, state);
      break;
    }
    case ReactiveValueKind.ConditionalExpression: {
      const { test, consequent, alternate } = x;
      transformValue(self, id, test, state);
      transformValue(self, id, consequent, state);
      transformValue(self, id, alternate, state);
      break;
    }
    case ReactiveValueKind.SequenceExpression: {
      const instructions = x.instructions;
      const seqId = x.id;
      const inner = x.value;
      for (const instruction of instructions.all()) reactiveFunctionTransformVisitInstruction(self, instruction, state);
      transformValue(self, seqId, inner, state);
      break;
    }
    case ReactiveValueKind.Instruction: {
      if (x.value.kind === InstructionValueKind.FunctionExpression || x.value.kind === InstructionValueKind.ObjectMethod) {
        const loweredFunc = x.value.loweredFunc;
        // Collect operands before visiting to avoid borrow conflict
        // (self.env() borrows self immutably, self.visit_place() needs &mut self).
        const context2 = self.reactiveFunctionTransformEnv().functions.room[loweredFunc.func].context;
        const context = pinned(recordsOver(recordsMade(context2.length, i => pinned(context2.room[i].clone()))));
        for (const item of context.all()) reactiveFunctionTransformVisitPlace(self, id, item, state);
        break;
      }
      const instrValue: InstructionValue = x.value;
      const iterator: Pinned<PlaceIter> = operands(instrValue, []);
      for (let place = iterator.next(); place !== null; place = iterator.next()) {
        reactiveFunctionTransformVisitPlace(self, id, place, state);
      }
      break;
    }
  }
}

export function ReactiveFunctionTransformVisitInstruction<
  Self extends { reactiveFunctionTransformEnv(): Pinned<Environment> } & ReactiveFunctionTransform<U>,
  U,
>(self: Self, instruction: Pinned<ReactiveInstruction>, state: U): void {
  ReactiveFunctionTransformTraverseInstruction<Self, U>(self, instruction, state);
}

function transformValue<Self extends { reactiveFunctionTransformEnv(): Pinned<Environment> } & ReactiveFunctionTransform<U>, U>(
  self: Self,
  id: EvaluationOrder,
  value: Ref<ReactiveValue>,
  state: U,
): void {
  ReactiveFunctionTransformVisitValue<Self, U>(self, id, value, state);
}

export function ReactiveFunctionTransformTraverseInstruction<
  Self extends { reactiveFunctionTransformEnv(): Pinned<Environment> } & ReactiveFunctionTransform<U>,
  U,
>(self: Self, instruction: Pinned<ReactiveInstruction>, state: U): void {
  visitId<Self, U>(self, instruction.id, state);
  // Visit instruction-level lvalue
  const lvalue = instruction.lvalue;
  if (lvalue !== null) visitLvalue(self, instruction.id, lvalue, state);
  // Visit value-level lvalues (TS: eachInstructionValueLValue)
  const x = instruction.value;
  if (x.kind === ReactiveValueKind.Instruction) {
    const iterator = pinned(valueLvalues(x.value));
    for (let place = iterator.next(); place !== null; place = iterator.next()) visitLvalue(self, instruction.id, place, state);
  }
  const ref = new Ref<ReactiveValue>(instruction.value);
  try {
    transformValue(self, instruction.id, ref, state);
  } finally {
    instruction.value = ref.value;
  }
}

export function ReactiveFunctionTransformVisitTerminal<
  Self extends { reactiveFunctionTransformEnv(): Pinned<Environment> } & ReactiveFunctionTransform<U>,
  U,
>(self: Self, stmt: Pinned<ReactiveTerminalStatement>, state: U): void {
  ReactiveFunctionTransformTraverseTerminal<Self, U>(self, stmt, state);
}

export function ReactiveFunctionTransformTraverseTerminal<
  Self extends { reactiveFunctionTransformEnv(): Pinned<Environment> } & ReactiveFunctionTransform<U>,
  U,
>(self: Self, stmt: Pinned<ReactiveTerminalStatement>, state: U): void {
  const id = terminalId(stmt.terminal);
  visitId<Self, U>(self, id, state);
  const terminal = stmt.terminal;
  switch (terminal.kind) {
    case ReactiveTerminalKind.Break:
    case ReactiveTerminalKind.Continue:
      break;
    case ReactiveTerminalKind.Return: {
      const value = terminal.value;
      const id = terminal.id;
      reactiveFunctionTransformVisitPlace(self, id, value, state);
      break;
    }
    case ReactiveTerminalKind.Throw: {
      const value = terminal.value;
      const id = terminal.id;
      reactiveFunctionTransformVisitPlace(self, id, value, state);
      break;
    }
    case ReactiveTerminalKind.For: {
      let init = terminal.init;
      let test = terminal.test;
      let update = terminal.update;
      const loopBlock = terminal.loopBlock;
      const id = terminal.id;
      const ref = new Ref<ReactiveValue>(init);
      try {
        transformValue(self, id, ref, state);
      } finally {
        init = ref.value;
        stmt.terminal = withInitOfReactiveTerminal(stmt.terminal, init);
      }
      const ref2 = new Ref<ReactiveValue>(test);
      try {
        transformValue(self, id, ref2, state);
      } finally {
        test = ref2.value;
        stmt.terminal = withTestOfReactiveTerminal(stmt.terminal, test);
      }
      const update2 = update;
      if (update2 !== null) {
        const ref = new Ref<ReactiveValue>(update!);
        try {
          transformValue(self, id, ref, state);
        } finally {
          update = ref.value;
          stmt.terminal = withUpdateOfReactiveTerminal(stmt.terminal, update);
        }
      }
      reactiveFunctionTransformVisitBlock(self, loopBlock, state);
      break;
    }
    case ReactiveTerminalKind.ForOf: {
      let init = terminal.init;
      let test = terminal.test;
      const loopBlock = terminal.loopBlock;
      const id = terminal.id;
      const ref = new Ref<ReactiveValue>(init);
      try {
        transformValue(self, id, ref, state);
      } finally {
        init = ref.value;
        stmt.terminal = withInitOfReactiveTerminal(stmt.terminal, init);
      }
      const ref2 = new Ref<ReactiveValue>(test);
      try {
        transformValue(self, id, ref2, state);
      } finally {
        test = ref2.value;
        stmt.terminal = withTestOfReactiveTerminal(stmt.terminal, test);
      }
      reactiveFunctionTransformVisitBlock(self, loopBlock, state);
      break;
    }
    case ReactiveTerminalKind.ForIn: {
      let init = terminal.init;
      const loopBlock = terminal.loopBlock;
      const id = terminal.id;
      const ref = new Ref<ReactiveValue>(init);
      try {
        transformValue(self, id, ref, state);
      } finally {
        init = ref.value;
        stmt.terminal = withInitOfReactiveTerminal(stmt.terminal, init);
      }
      reactiveFunctionTransformVisitBlock(self, loopBlock, state);
      break;
    }
    case ReactiveTerminalKind.DoWhile: {
      const loopBlock = terminal.loopBlock;
      let test = terminal.test;
      const id = terminal.id;
      reactiveFunctionTransformVisitBlock(self, loopBlock, state);
      const ref = new Ref<ReactiveValue>(test);
      try {
        transformValue(self, id, ref, state);
      } finally {
        test = ref.value;
        stmt.terminal = withTestOfReactiveTerminal(stmt.terminal, test);
      }
      break;
    }
    case ReactiveTerminalKind.While: {
      let test = terminal.test;
      const loopBlock = terminal.loopBlock;
      const id = terminal.id;
      const ref = new Ref<ReactiveValue>(test);
      try {
        transformValue(self, id, ref, state);
      } finally {
        test = ref.value;
        stmt.terminal = withTestOfReactiveTerminal(stmt.terminal, test);
      }
      reactiveFunctionTransformVisitBlock(self, loopBlock, state);
      break;
    }
    case ReactiveTerminalKind.If: {
      const { test, consequent } = terminal;
      const alternate = terminal.alternate;
      const id = terminal.id;
      reactiveFunctionTransformVisitPlace(self, id, test, state);
      reactiveFunctionTransformVisitBlock(self, consequent, state);
      if (alternate !== null) reactiveFunctionTransformVisitBlock(self, alternate, state);
      break;
    }
    case ReactiveTerminalKind.Switch: {
      const { test, cases } = terminal;
      const id = terminal.id;
      reactiveFunctionTransformVisitPlace(self, id, test, state);
      for (const case2 of cases.all()) {
        const t = case2.test;
        if (t !== null) reactiveFunctionTransformVisitPlace(self, id, t, state);
        const block = case2.block;
        if (block !== null) reactiveFunctionTransformVisitBlock(self, block, state);
      }
      break;
    }
    case ReactiveTerminalKind.Label:
      reactiveFunctionTransformVisitBlock(self, terminal.block, state);
      break;
    case ReactiveTerminalKind.Try: {
      const block = terminal.block;
      const handlerBinding = terminal.handlerBinding;
      const handler = terminal.handler;
      const id = terminal.id;
      reactiveFunctionTransformVisitBlock(self, block, state);
      if (handlerBinding !== null) reactiveFunctionTransformVisitPlace(self, id, handlerBinding, state);
      reactiveFunctionTransformVisitBlock(self, handler, state);
      break;
    }
  }
}

export function ReactiveFunctionTransformVisitScope<Self extends ReactiveFunctionTransform<U>, U>(
  self: Self,
  scope: Pinned<ReactiveScopeBlock>,
  state: U,
): void {
  "use inline";
  ReactiveFunctionTransformTraverseScope<Self, U>(self, scope, state);
}

export function ReactiveFunctionTransformTraverseScope<Self extends ReactiveFunctionTransform<U>, U>(
  self: Self,
  scope: Pinned<ReactiveScopeBlock>,
  state: U,
): void {
  reactiveFunctionTransformVisitBlock(self, scope.instructions, state);
}

function ReactiveFunctionTransformVisitPrunedScope<Self extends ReactiveFunctionTransform<U>, U>(
  self: Self,
  scope: Pinned<PrunedReactiveScopeBlock>,
  state: U,
): void {
  ReactiveFunctionTransformTraversePrunedScope<Self, U>(self, scope, state);
}

function ReactiveFunctionTransformTraversePrunedScope<Self extends ReactiveFunctionTransform<U>, U>(
  self: Self,
  scope: Pinned<PrunedReactiveScopeBlock>,
  state: U,
): void {
  reactiveFunctionTransformVisitBlock(self, scope.instructions, state);
}

function ReactiveFunctionTransformVisitBlock<
  Self extends { reactiveFunctionTransformEnv(): Pinned<Environment> } & ReactiveFunctionTransform<U>,
  U,
>(self: Self, block: Pinned<Vec<ReactiveStatement>>, state: U): void {
  ReactiveFunctionTransformTraverseBlock<Self, U>(self, block, state);
}

function transformInstruction<Self extends ReactiveFunctionTransform<U>, U>(
  self: Self,
  instruction: Pinned<ReactiveInstruction>,
  state: U,
): Transformed {
  "use inline";
  reactiveFunctionTransformVisitInstruction(self, instruction, state);
  return { kind: TransformedKind.Keep };
}

function transformTerminal<Self extends ReactiveFunctionTransform<U>, U>(
  self: Self,
  stmt: Pinned<ReactiveTerminalStatement>,
  state: U,
): Transformed {
  "use inline";
  reactiveFunctionTransformVisitTerminal(self, stmt, state);
  return { kind: TransformedKind.Keep };
}

function transformScope<Self extends ReactiveFunctionTransform<Pinned<U>>, U>(
  self: Self,
  scope: Pinned<ReactiveScopeBlock>,
  state: Pinned<U>,
): Transformed {
  "use inline";
  reactiveFunctionTransformVisitScope(self, scope, state);
  return { kind: TransformedKind.Keep };
}

function transformPrunedScope<Self extends ReactiveFunctionTransform<U>, U>(
  self: Self,
  scope: Pinned<PrunedReactiveScopeBlock>,
  state: U,
): Transformed {
  "use inline";
  ReactiveFunctionTransformVisitPrunedScope<Self, U>(self, scope, state);
  return { kind: TransformedKind.Keep };
}

export function ReactiveFunctionTransformTraverseBlock<
  Self extends { reactiveFunctionTransformEnv(): Pinned<Environment> } & ReactiveFunctionTransform<U>,
  U,
>(self: Self, block: Pinned<Vec<ReactiveStatement>>, state: U): void {
  if (!self.reactiveFunctionTransformEnv().hasStack()) throw new ThrownCompilerError(CompilerError.from(nestedTooDeeply()));
  // `block` is discarded once there is a `nextBlock`.
  let nextBlock: Pinned<Vec<ReactiveStatement>> | null = null;
  const len = block.length;
  for (let i = 0; i < len; i++) {
    // In its place: what fails deep down has little stack left, and drops nothing of the tree there.
    const item = block.room[i];
    let transformed: Transformed;
    switch (item.kind) {
      case ReactiveStatementKind.Instruction: {
        const instr = item.value;
        transformed = reactiveFunctionTransformTransformInstruction(self, instr, state);
        break;
      }
      case ReactiveStatementKind.Scope: {
        const scope = item.value;
        transformed = reactiveFunctionTransformTransformScope(self, scope, state);
        break;
      }
      case ReactiveStatementKind.PrunedScope: {
        const scope = item.value;
        transformed = transformPrunedScope(self, scope, state);
        break;
      }
      case ReactiveStatementKind.Terminal: {
        const terminal = item.value;
        transformed = reactiveFunctionTransformTransformTerminal(self, terminal, state);
        break;
      }
    }
    switch (transformed.kind) {
      case TransformedKind.Keep:
        if (nextBlock !== null) {
          const ref = new Ref<ReactiveStatement>(block.room[i]);
          const result = take(ref);
          block.room[i] = ref.value;
          nextBlock.push(result);
        }
        break;
      case TransformedKind.Remove:
        if (nextBlock === null) {
          const all = pinned(new Vec<ReactiveStatement>());
          all.reserve(i);
          for (let i2 = 0; i2 < i; i2++) {
            const ref = new Ref<ReactiveStatement>(block.room[i2]);
            const result = take(ref);
            block.room[i2] = ref.value;
            all.push(result);
          }
          nextBlock = all;
        }
        break;
      case TransformedKind.Replace: {
        const replacement = transformed.value;
        if (nextBlock === null) {
          const all = pinned(new Vec<ReactiveStatement>());
          all.reserve(i);
          for (let i2 = 0; i2 < i; i2++) {
            const ref = new Ref<ReactiveStatement>(block.room[i2]);
            const result = take(ref);
            block.room[i2] = ref.value;
            all.push(result);
          }
          nextBlock = all;
        }
        nextBlock.push(replacement);
        break;
      }
      case TransformedKind.ReplaceMany: {
        const replacements = transformed.value;
        if (nextBlock === null) {
          const all = pinned(new Vec<ReactiveStatement>());
          all.reserve(i);
          for (let i2 = 0; i2 < i; i2++) {
            const ref = new Ref<ReactiveStatement>(block.room[i2]);
            const result = take(ref);
            block.room[i2] = ref.value;
            all.push(result);
          }
          nextBlock = all;
        }
        nextBlock.add(replacements.all());
        break;
      }
    }
  }
  if (nextBlock !== null) block.become(nextBlock);
}

function take(statement: Ref<ReactiveStatement>): ReactiveStatement {
  const placeholder: ReactiveStatement = {
    kind: ReactiveStatementKind.Instruction,
    value: new ReactiveInstruction(
      /* id */ 0,
      /* lvalue */ null,
      { kind: ReactiveValueKind.Instruction, value: { kind: InstructionValueKind.Debugger, loc: null } },
      /* loc */ null,
    ),
  };
  const old = statement.value;
  statement.value = placeholder;
  return old;
}

/**
 * Entry point for transforming a reactive function.
 * TS: `visitReactiveFunction` (used with transforms too)
 */
export function transformReactiveFunction<T_ extends ReactiveFunctionTransform<U>, U>(
  func: Pinned<ReactiveFunction>,
  transform: T_,
  state: U,
): void {
  reactiveFunctionTransformVisitBlock(transform, func.body, state);
}

function terminalId(terminal: ReactiveTerminal): EvaluationOrder {
  switch (terminal.kind) {
    case ReactiveTerminalKind.Break:
      return terminal.id;
    case ReactiveTerminalKind.Continue:
      return terminal.id;
    case ReactiveTerminalKind.Return:
      return terminal.id;
    case ReactiveTerminalKind.Throw:
      return terminal.id;
    case ReactiveTerminalKind.Switch:
      return terminal.id;
    case ReactiveTerminalKind.DoWhile:
      return terminal.id;
    case ReactiveTerminalKind.While:
      return terminal.id;
    case ReactiveTerminalKind.For:
      return terminal.id;
    case ReactiveTerminalKind.ForOf:
      return terminal.id;
    case ReactiveTerminalKind.ForIn:
      return terminal.id;
    case ReactiveTerminalKind.If:
      return terminal.id;
    case ReactiveTerminalKind.Label:
      return terminal.id;
    case ReactiveTerminalKind.Try:
      return terminal.id;
  }
}

export function reactiveFunctionVisitorVisitBlock_AssertWellFormedBreakTargetsVisitor2(
  self: Pinned<ReactiveScopesAssertWellFormedBreakTargetsVisitor>,
  block: Pinned<Vec<ReactiveStatement>>,
  state: Pinned<HashSet<BlockId, typeof OfBlockId>>,
): void {
  "use inline";
  return ReactiveFunctionVisitorVisitBlock<
    Pinned<ReactiveScopesAssertWellFormedBreakTargetsVisitor>,
    typeof OfAssertWellFormedBreakTargetsVisitor,
    Pinned<HashSet<BlockId, typeof OfBlockId>>
  >(self, block, state, OfAssertWellFormedBreakTargetsVisitor);
}

export function reactiveFunctionVisitorVisitBlock_FindAllScopesVisitor2(
  self: FindAllScopesVisitor,
  block: Pinned<Vec<ReactiveStatement>>,
  state: Pinned<HashSet<ScopeId, typeof OfScopeId>>,
): void {
  "use inline";
  return ReactiveFunctionVisitorVisitBlock<FindAllScopesVisitor, typeof OfFindAllScopesVisitor, Pinned<HashSet<ScopeId, typeof OfScopeId>>>(
    self,
    block,
    state,
    OfFindAllScopesVisitor,
  );
}

export function reactiveFunctionVisitorVisitBlock_CheckInstructionsAgainstScopesVisitor2(
  self: CheckInstructionsAgainstScopesVisitor,
  block: Pinned<Vec<ReactiveStatement>>,
  state: Pinned<CheckState>,
): void {
  "use inline";
  return ReactiveFunctionVisitorVisitBlock<
    CheckInstructionsAgainstScopesVisitor,
    typeof OfCheckInstructionsAgainstScopesVisitor,
    Pinned<CheckState>
  >(self, block, state, OfCheckInstructionsAgainstScopesVisitor);
}

export function reactiveFunctionVisitorVisitBlock_CollectReferencedLabels2(
  self: CollectReferencedLabels,
  block: Pinned<Vec<ReactiveStatement>>,
  state: Pinned<IdMap<BlockId, true>>,
): void {
  "use inline";
  return ReactiveFunctionVisitorVisitBlock<CollectReferencedLabels, typeof OfCollectReferencedLabels, Pinned<IdMap<BlockId, true>>>(
    self,
    block,
    state,
    OfCollectReferencedLabels,
  );
}

export function reactiveFunctionVisitorVisitBlock_CollectVisitor2(
  self: CollectVisitor,
  block: Pinned<Vec<ReactiveStatement>>,
  state: Pinned<IdBitSet<IdentifierId>>,
): void {
  "use inline";
  return ReactiveFunctionVisitorVisitBlock<CollectVisitor, typeof OfCollectVisitor, Pinned<IdBitSet<IdentifierId>>>(
    self,
    block,
    state,
    OfCollectVisitor,
  );
}

export function reactiveFunctionVisitorVisitBlock_PruneUnusedLvaluesVisitor2(
  self: ReactiveScopesPruneUnusedLvaluesVisitor,
  block: Pinned<Vec<ReactiveStatement>>,
  state: Pinned<HashSet<DeclarationId, typeof OfDeclarationId>>,
): void {
  "use inline";
  return ReactiveFunctionVisitorVisitBlock<
    ReactiveScopesPruneUnusedLvaluesVisitor,
    typeof OfPruneUnusedLvaluesVisitor,
    Pinned<HashSet<DeclarationId, typeof OfDeclarationId>>
  >(self, block, state, OfPruneUnusedLvaluesVisitor);
}

export function reactiveFunctionVisitorVisitBlock_FindLastUsageVisitor2(
  self: FindLastUsageVisitor,
  block: Pinned<Vec<ReactiveStatement>>,
  state: Pinned<IdMap<DeclarationId, EvaluationOrder>>,
): void {
  "use inline";
  return ReactiveFunctionVisitorVisitBlock<
    FindLastUsageVisitor,
    typeof OfFindLastUsageVisitor,
    Pinned<IdMap<DeclarationId, EvaluationOrder>>
  >(self, block, state, OfFindLastUsageVisitor);
}

export function reactiveFunctionVisitorVisitBlock_CollectDependenciesVisitor2(
  self: CollectDependenciesVisitor,
  block: Pinned<Vec<ReactiveStatement>>,
  state: Ref<[Pinned<CollectState>, Pinned<Vec<ScopeId>>]>,
): void {
  "use inline";
  return ReactiveFunctionVisitorVisitBlock<
    CollectDependenciesVisitor,
    typeof OfCollectDependenciesVisitor,
    Ref<[Pinned<CollectState>, Pinned<Vec<ScopeId>>]>
  >(self, block, state, OfCollectDependenciesVisitor);
}

export function reactiveFunctionVisitorTraverseValue_PruneUnusedLvaluesVisitor2(
  self: ReactiveScopesPruneUnusedLvaluesVisitor,
  id: EvaluationOrder,
  value: ReactiveValue,
  state: Pinned<HashSet<DeclarationId, typeof OfDeclarationId>>,
): void {
  "use inline";
  return traverseValue2<ReactiveScopesPruneUnusedLvaluesVisitor, HashSet<DeclarationId, typeof OfDeclarationId>>(
    self,
    id,
    value,
    state,
    reactiveFunctionVisitorVisitValue_PruneUnusedLvaluesVisitor2,
    ownVisitInstruction,
  );
}

export function reactiveFunctionVisitorVisitInstruction_RenameVariablesVisitor2(
  self: ReactiveScopesRenameVariablesVisitor,
  instruction: Pinned<ReactiveInstruction>,
  state: Pinned<Scopes>,
): void {
  return ReactiveFunctionVisitorVisitInstruction<ReactiveScopesRenameVariablesVisitor, Scopes>(
    self,
    instruction,
    state,
    reactiveFunctionVisitorTraverseInstruction_RenameVariablesVisitor2,
  );
}

export function reactiveFunctionVisitorVisitBlock_CountMemoBlockVisitor2(
  self: CountMemoBlockVisitor,
  block: Pinned<Vec<ReactiveStatement>>,
  state: Pinned<CountMemoBlockState>,
): void {
  "use inline";
  return ReactiveFunctionVisitorVisitBlock<CountMemoBlockVisitor, typeof OfCountMemoBlockVisitor, Pinned<CountMemoBlockState>>(
    self,
    block,
    state,
    OfCountMemoBlockVisitor,
  );
}

export function reactiveFunctionVisitorTraverseValue_CollectDependenciesVisitor2(
  self: CollectDependenciesVisitor,
  id: EvaluationOrder,
  value: ReactiveValue,
  state: Ref<[Pinned<CollectState>, Pinned<Vec<ScopeId>>]>,
): void {
  "use inline";
  return ReactiveFunctionVisitorTraverseValue<CollectDependenciesVisitor, Ref<[Pinned<CollectState>, Pinned<Vec<ScopeId>>]>>(
    self,
    id,
    value,
    state,
    ownVisitInstruction,
  );
}

export function reactiveFunctionVisitorTraverseValue_CollectReferencedLabels2(
  self: CollectReferencedLabels,
  id: EvaluationOrder,
  value: ReactiveValue,
  state: Pinned<IdMap<BlockId, true>>,
): void {
  "use inline";
  return ReactiveFunctionVisitorTraverseValue<CollectReferencedLabels, Pinned<IdMap<BlockId, true>>>(
    self,
    id,
    value,
    state,
    reactiveFunctionVisitorVisitInstruction_CollectReferencedLabels2,
  );
}

export function reactiveFunctionVisitorTraverseInstruction_CollectReferencedLabels2(
  self: CollectReferencedLabels,
  instruction: Pinned<ReactiveInstruction>,
  state: Pinned<IdMap<BlockId, true>>,
): void {
  "use inline";
  return ReactiveFunctionVisitorTraverseInstruction<CollectReferencedLabels, IdMap<BlockId, true>>(
    self,
    instruction,
    state,
    reactiveFunctionVisitorTraverseValue_CollectReferencedLabels2,
  );
}

export function reactiveFunctionVisitorTraverseValue_CountMemoBlockVisitor2(
  self: CountMemoBlockVisitor,
  id: EvaluationOrder,
  value: ReactiveValue,
  state: Pinned<CountMemoBlockState>,
): void {
  "use inline";
  return ReactiveFunctionVisitorTraverseValue<CountMemoBlockVisitor, Pinned<CountMemoBlockState>>(
    self,
    id,
    value,
    state,
    reactiveFunctionVisitorVisitInstruction_CountMemoBlockVisitor2,
  );
}

export function reactiveFunctionVisitorTraverseInstruction_CountMemoBlockVisitor2(
  self: CountMemoBlockVisitor,
  instruction: Pinned<ReactiveInstruction>,
  state: Pinned<CountMemoBlockState>,
): void {
  return ReactiveFunctionVisitorTraverseInstruction<CountMemoBlockVisitor, CountMemoBlockState>(
    self,
    instruction,
    state,
    reactiveFunctionVisitorTraverseValue_CountMemoBlockVisitor2,
  );
}

export function reactiveFunctionVisitorTraverseTerminal_CountMemoBlockVisitor2(
  self: CountMemoBlockVisitor,
  stmt: Pinned<ReactiveTerminalStatement>,
  state: Pinned<CountMemoBlockState>,
): void {
  "use inline";
  return traverseTerminal2<CountMemoBlockVisitor, typeof OfCountMemoBlockVisitor, Pinned<CountMemoBlockState>>(
    self,
    stmt,
    state,
    OfCountMemoBlockVisitor,
  );
}

export function reactiveFunctionVisitorTraverseValue_FindAllScopesVisitor2(
  self: FindAllScopesVisitor,
  id: EvaluationOrder,
  value: ReactiveValue,
  state: Pinned<HashSet<ScopeId, typeof OfScopeId>>,
): void {
  "use inline";
  return ReactiveFunctionVisitorTraverseValue<FindAllScopesVisitor, Pinned<HashSet<ScopeId, typeof OfScopeId>>>(
    self,
    id,
    value,
    state,
    reactiveFunctionVisitorVisitInstruction_FindAllScopesVisitor2,
  );
}

export function reactiveFunctionVisitorTraverseInstruction_FindAllScopesVisitor2(
  self: FindAllScopesVisitor,
  instruction: Pinned<ReactiveInstruction>,
  state: Pinned<HashSet<ScopeId, typeof OfScopeId>>,
): void {
  "use inline";
  return ReactiveFunctionVisitorTraverseInstruction<FindAllScopesVisitor, HashSet<ScopeId, typeof OfScopeId>>(
    self,
    instruction,
    state,
    reactiveFunctionVisitorTraverseValue_FindAllScopesVisitor2,
  );
}

export function reactiveFunctionVisitorTraverseTerminal_FindAllScopesVisitor2(
  self: FindAllScopesVisitor,
  stmt: Pinned<ReactiveTerminalStatement>,
  state: Pinned<HashSet<ScopeId, typeof OfScopeId>>,
): void {
  "use inline";
  return traverseTerminal2<FindAllScopesVisitor, typeof OfFindAllScopesVisitor, Pinned<HashSet<ScopeId, typeof OfScopeId>>>(
    self,
    stmt,
    state,
    OfFindAllScopesVisitor,
  );
}

export function reactiveFunctionVisitorTraverseInstruction_AssertWellFormedBreakTargetsVisitor2(
  self: Pinned<ReactiveScopesAssertWellFormedBreakTargetsVisitor>,
  instruction: Pinned<ReactiveInstruction>,
  state: Pinned<HashSet<BlockId, typeof OfBlockId>>,
): void {
  "use inline";
  return ReactiveFunctionVisitorTraverseInstruction<
    Pinned<ReactiveScopesAssertWellFormedBreakTargetsVisitor>,
    HashSet<BlockId, typeof OfBlockId>
  >(self, instruction, state, reactiveFunctionVisitorTraverseValue_AssertWellFormedBreakTargetsVisitor2);
}

export function reactiveFunctionVisitorTraverseInstruction_CheckInstructionsAgainstScopesVisitor2(
  self: CheckInstructionsAgainstScopesVisitor,
  instruction: Pinned<ReactiveInstruction>,
  state: Pinned<CheckState>,
): void {
  return ReactiveFunctionVisitorTraverseInstruction<CheckInstructionsAgainstScopesVisitor, CheckState>(
    self,
    instruction,
    state,
    reactiveFunctionVisitorTraverseValue_CheckInstructionsAgainstScopesVisitor2,
  );
}

export function reactiveFunctionVisitorTraverseTerminal_CheckInstructionsAgainstScopesVisitor2(
  self: CheckInstructionsAgainstScopesVisitor,
  stmt: Pinned<ReactiveTerminalStatement>,
  state: Pinned<CheckState>,
): void {
  return ReactiveFunctionVisitorTraverseTerminal<CheckInstructionsAgainstScopesVisitor, CheckState>(
    self,
    stmt,
    state,
    reactiveFunctionVisitorVisitValue_CheckInstructionsAgainstScopesVisitor2,
    reactiveFunctionVisitorVisitBlock_CheckInstructionsAgainstScopesVisitor2,
  );
}

export function reactiveFunctionVisitorTraverseInstruction_FindLastUsageVisitor2(
  self: FindLastUsageVisitor,
  instruction: Pinned<ReactiveInstruction>,
  state: Pinned<IdMap<DeclarationId, EvaluationOrder>>,
): void {
  "use inline";
  return ReactiveFunctionVisitorTraverseInstruction<FindLastUsageVisitor, IdMap<DeclarationId, EvaluationOrder>>(
    self,
    instruction,
    state,
    reactiveFunctionVisitorTraverseValue_FindLastUsageVisitor2,
  );
}

export function reactiveFunctionVisitorTraverseTerminal_FindLastUsageVisitor2(
  self: FindLastUsageVisitor,
  stmt: Pinned<ReactiveTerminalStatement>,
  state: Pinned<IdMap<DeclarationId, EvaluationOrder>>,
): void {
  "use inline";
  return ReactiveFunctionVisitorTraverseTerminal<FindLastUsageVisitor, IdMap<DeclarationId, EvaluationOrder>>(
    self,
    stmt,
    state,
    reactiveFunctionVisitorVisitValue_FindLastUsageVisitor2,
    reactiveFunctionVisitorVisitBlock_FindLastUsageVisitor2,
  );
}

export function reactiveFunctionVisitorTraverseTerminal_PruneUnusedLvaluesVisitor2(
  self: ReactiveScopesPruneUnusedLvaluesVisitor,
  stmt: Pinned<ReactiveTerminalStatement>,
  state: Pinned<HashSet<DeclarationId, typeof OfDeclarationId>>,
): void {
  "use inline";
  return ReactiveFunctionVisitorTraverseTerminal<ReactiveScopesPruneUnusedLvaluesVisitor, HashSet<DeclarationId, typeof OfDeclarationId>>(
    self,
    stmt,
    state,
    reactiveFunctionVisitorVisitValue_PruneUnusedLvaluesVisitor2,
    reactiveFunctionVisitorVisitBlock_PruneUnusedLvaluesVisitor2,
  );
}

export function reactiveFunctionVisitorTraverseInstruction_CollectVisitor2(
  self: CollectVisitor,
  instruction: Pinned<ReactiveInstruction>,
  state: Pinned<IdBitSet<IdentifierId>>,
): void {
  return traverseInstruction2<CollectVisitor, IdBitSet<IdentifierId>>(
    self,
    instruction,
    state,
    reactiveFunctionVisitorVisitValue_CollectVisitor2,
  );
}

export function reactiveFunctionVisitorTraverseTerminal_CollectVisitor2(
  self: CollectVisitor,
  stmt: Pinned<ReactiveTerminalStatement>,
  state: Pinned<IdBitSet<IdentifierId>>,
): void {
  "use inline";
  return ReactiveFunctionVisitorTraverseTerminal<CollectVisitor, IdBitSet<IdentifierId>>(
    self,
    stmt,
    state,
    reactiveFunctionVisitorVisitValue_CollectVisitor2,
    reactiveFunctionVisitorVisitBlock_CollectVisitor2,
  );
}

export function reactiveFunctionVisitorTraverseInstruction_RenameVariablesVisitor2(
  self: ReactiveScopesRenameVariablesVisitor,
  instruction: Pinned<ReactiveInstruction>,
  state: Pinned<Scopes>,
): void {
  return traverseInstruction2<ReactiveScopesRenameVariablesVisitor, Scopes>(self, instruction, state, ownVisitValue);
}

export function reactiveFunctionVisitorTraverseTerminal_RenameVariablesVisitor2(
  self: ReactiveScopesRenameVariablesVisitor,
  stmt: Pinned<ReactiveTerminalStatement>,
  state: Pinned<Scopes>,
): void {
  return ReactiveFunctionVisitorTraverseTerminal<ReactiveScopesRenameVariablesVisitor, Scopes>(
    self,
    stmt,
    state,
    ownVisitValue,
    ownVisitBlock,
  );
}

function reactiveFunctionVisitorVisitValue_PruneUnusedLvaluesVisitor2(
  self: ReactiveScopesPruneUnusedLvaluesVisitor,
  id: EvaluationOrder,
  value: ReactiveValue,
  state: Pinned<HashSet<DeclarationId, typeof OfDeclarationId>>,
): void {
  "use inline";
  return ReactiveFunctionVisitorVisitValue<ReactiveScopesPruneUnusedLvaluesVisitor, Pinned<HashSet<DeclarationId, typeof OfDeclarationId>>>(
    self,
    id,
    value,
    state,
    reactiveFunctionVisitorTraverseValue_PruneUnusedLvaluesVisitor2,
  );
}

function reactiveFunctionVisitorVisitInstruction_CollectReferencedLabels2(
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

function reactiveFunctionVisitorVisitInstruction_CountMemoBlockVisitor2(
  self: CountMemoBlockVisitor,
  instruction: Pinned<ReactiveInstruction>,
  state: Pinned<CountMemoBlockState>,
): void {
  return ReactiveFunctionVisitorVisitInstruction<CountMemoBlockVisitor, CountMemoBlockState>(
    self,
    instruction,
    state,
    reactiveFunctionVisitorTraverseInstruction_CountMemoBlockVisitor2,
  );
}

function reactiveFunctionVisitorVisitInstruction_FindAllScopesVisitor2(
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

function reactiveFunctionVisitorTraverseValue_AssertWellFormedBreakTargetsVisitor2(
  self: Pinned<ReactiveScopesAssertWellFormedBreakTargetsVisitor>,
  id: EvaluationOrder,
  value: ReactiveValue,
  state: Pinned<HashSet<BlockId, typeof OfBlockId>>,
): void {
  "use inline";
  return ReactiveFunctionVisitorTraverseValue<
    Pinned<ReactiveScopesAssertWellFormedBreakTargetsVisitor>,
    Pinned<HashSet<BlockId, typeof OfBlockId>>
  >(self, id, value, state, reactiveFunctionVisitorVisitInstruction_AssertWellFormedBreakTargetsVisitor2);
}

function reactiveFunctionVisitorTraverseValue_CheckInstructionsAgainstScopesVisitor2(
  self: CheckInstructionsAgainstScopesVisitor,
  id: EvaluationOrder,
  value: ReactiveValue,
  state: Pinned<CheckState>,
): void {
  "use inline";
  return traverseValue2<CheckInstructionsAgainstScopesVisitor, CheckState>(
    self,
    id,
    value,
    state,
    reactiveFunctionVisitorVisitValue_CheckInstructionsAgainstScopesVisitor2,
    reactiveFunctionVisitorVisitInstruction_CheckInstructionsAgainstScopesVisitor2,
  );
}

function reactiveFunctionVisitorVisitValue_CheckInstructionsAgainstScopesVisitor2(
  self: CheckInstructionsAgainstScopesVisitor,
  id: EvaluationOrder,
  value: ReactiveValue,
  state: Pinned<CheckState>,
): void {
  "use inline";
  return ReactiveFunctionVisitorVisitValue<CheckInstructionsAgainstScopesVisitor, Pinned<CheckState>>(
    self,
    id,
    value,
    state,
    reactiveFunctionVisitorTraverseValue_CheckInstructionsAgainstScopesVisitor2,
  );
}

function reactiveFunctionVisitorTraverseValue_FindLastUsageVisitor2(
  self: FindLastUsageVisitor,
  id: EvaluationOrder,
  value: ReactiveValue,
  state: Pinned<IdMap<DeclarationId, EvaluationOrder>>,
): void {
  "use inline";
  return traverseValue2<FindLastUsageVisitor, IdMap<DeclarationId, EvaluationOrder>>(
    self,
    id,
    value,
    state,
    reactiveFunctionVisitorVisitValue_FindLastUsageVisitor2,
    reactiveFunctionVisitorVisitInstruction_FindLastUsageVisitor2,
  );
}

function reactiveFunctionVisitorVisitValue_FindLastUsageVisitor2(
  self: FindLastUsageVisitor,
  id: EvaluationOrder,
  value: ReactiveValue,
  state: Pinned<IdMap<DeclarationId, EvaluationOrder>>,
): void {
  "use inline";
  return ReactiveFunctionVisitorVisitValue<FindLastUsageVisitor, Pinned<IdMap<DeclarationId, EvaluationOrder>>>(
    self,
    id,
    value,
    state,
    reactiveFunctionVisitorTraverseValue_FindLastUsageVisitor2,
  );
}

function reactiveFunctionVisitorVisitValue_CollectVisitor2(
  self: CollectVisitor,
  id: EvaluationOrder,
  value: ReactiveValue,
  state: Pinned<IdBitSet<IdentifierId>>,
): void {
  "use inline";
  return ReactiveFunctionVisitorVisitValue<CollectVisitor, Pinned<IdBitSet<IdentifierId>>>(
    self,
    id,
    value,
    state,
    reactiveFunctionVisitorTraverseValue_CollectVisitor2,
  );
}

function reactiveFunctionVisitorVisitInstruction_AssertWellFormedBreakTargetsVisitor2(
  self: Pinned<ReactiveScopesAssertWellFormedBreakTargetsVisitor>,
  instruction: Pinned<ReactiveInstruction>,
  state: Pinned<HashSet<BlockId, typeof OfBlockId>>,
): void {
  "use inline";
  return ReactiveFunctionVisitorVisitInstruction<
    Pinned<ReactiveScopesAssertWellFormedBreakTargetsVisitor>,
    HashSet<BlockId, typeof OfBlockId>
  >(self, instruction, state, reactiveFunctionVisitorTraverseInstruction_AssertWellFormedBreakTargetsVisitor2);
}

function reactiveFunctionVisitorVisitInstruction_CheckInstructionsAgainstScopesVisitor2(
  self: CheckInstructionsAgainstScopesVisitor,
  instruction: Pinned<ReactiveInstruction>,
  state: Pinned<CheckState>,
): void {
  return ReactiveFunctionVisitorVisitInstruction<CheckInstructionsAgainstScopesVisitor, CheckState>(
    self,
    instruction,
    state,
    reactiveFunctionVisitorTraverseInstruction_CheckInstructionsAgainstScopesVisitor2,
  );
}

function reactiveFunctionVisitorVisitInstruction_FindLastUsageVisitor2(
  self: FindLastUsageVisitor,
  instruction: Pinned<ReactiveInstruction>,
  state: Pinned<IdMap<DeclarationId, EvaluationOrder>>,
): void {
  "use inline";
  return ReactiveFunctionVisitorVisitInstruction<FindLastUsageVisitor, IdMap<DeclarationId, EvaluationOrder>>(
    self,
    instruction,
    state,
    reactiveFunctionVisitorTraverseInstruction_FindLastUsageVisitor2,
  );
}

function reactiveFunctionVisitorTraverseValue_CollectVisitor2(
  self: CollectVisitor,
  id: EvaluationOrder,
  value: ReactiveValue,
  state: Pinned<IdBitSet<IdentifierId>>,
): void {
  "use inline";
  return traverseValue2<CollectVisitor, IdBitSet<IdentifierId>>(
    self,
    id,
    value,
    state,
    reactiveFunctionVisitorVisitValue_CollectVisitor2,
    reactiveFunctionVisitorVisitInstruction_CollectVisitor2,
  );
}

function reactiveFunctionVisitorVisitInstruction_CollectVisitor2(
  self: CollectVisitor,
  instruction: Pinned<ReactiveInstruction>,
  state: Pinned<IdBitSet<IdentifierId>>,
): void {
  return ReactiveFunctionVisitorVisitInstruction<CollectVisitor, IdBitSet<IdentifierId>>(
    self,
    instruction,
    state,
    reactiveFunctionVisitorTraverseInstruction_CollectVisitor2,
  );
}

// From src/react_compiler/reactive_scopes/visitors.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
