"use on demand";
"use among threads";
import { Ref, unreachable } from "../../../rust/core.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Records, recordsMade, recordsOver } from "../../../rust/records.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import type { SourceLocation } from "../diagnostics/index.ts";
import {
  type BlockId,
  type EvaluationOrder,
  type InstructionValue,
  type LogicalOperator,
  type ParamPattern,
  type Place,
  type ScopeId,
  cloneInstructionValue,
} from "./index.ts";

export function cloneReactiveStatement(reactiveStatement: ReactiveStatement): ReactiveStatement {
  switch (reactiveStatement.kind) {
    case ReactiveStatementKind.Instruction:
      return { kind: ReactiveStatementKind.Instruction, value: pinned(reactiveStatement.value.clone()) };
    case ReactiveStatementKind.Terminal:
      return { kind: ReactiveStatementKind.Terminal, value: pinned(reactiveStatement.value.clone()) };
    case ReactiveStatementKind.Scope:
      return { kind: ReactiveStatementKind.Scope, value: pinned(reactiveStatement.value.clone()) };
    case ReactiveStatementKind.PrunedScope:
      return { kind: ReactiveStatementKind.PrunedScope, value: pinned(reactiveStatement.value.clone()) };
  }
}

function cloneReactiveTerminal(reactiveTerminal: ReactiveTerminal): ReactiveTerminal {
  switch (reactiveTerminal.kind) {
    case ReactiveTerminalKind.Break:
      return {
        kind: ReactiveTerminalKind.Break,
        target: reactiveTerminal.target,
        id: reactiveTerminal.id,
        targetKind: reactiveTerminal.targetKind,
        loc: reactiveTerminal.loc,
      };
    case ReactiveTerminalKind.Continue:
      return {
        kind: ReactiveTerminalKind.Continue,
        target: reactiveTerminal.target,
        id: reactiveTerminal.id,
        targetKind: reactiveTerminal.targetKind,
        loc: reactiveTerminal.loc,
      };
    case ReactiveTerminalKind.Return:
      return {
        kind: ReactiveTerminalKind.Return,
        value: pinned(reactiveTerminal.value.clone()),
        id: reactiveTerminal.id,
        loc: reactiveTerminal.loc,
      };
    case ReactiveTerminalKind.Throw:
      return {
        kind: ReactiveTerminalKind.Throw,
        value: pinned(reactiveTerminal.value.clone()),
        id: reactiveTerminal.id,
        loc: reactiveTerminal.loc,
      };
    case ReactiveTerminalKind.Switch:
      return {
        kind: ReactiveTerminalKind.Switch,
        test: pinned(reactiveTerminal.test.clone()),
        cases: pinned(recordsOver(recordsMade(reactiveTerminal.cases.length, i => pinned(reactiveTerminal.cases.room[i].clone())))),
        id: reactiveTerminal.id,
        loc: reactiveTerminal.loc,
      };
    case ReactiveTerminalKind.DoWhile:
      return {
        kind: ReactiveTerminalKind.DoWhile,
        loopBlock: pinned(vecOf(reactiveTerminal.loopBlock.all().map(x => cloneReactiveStatement(x)))),
        test: cloneReactiveValue(reactiveTerminal.test),
        id: reactiveTerminal.id,
        loc: reactiveTerminal.loc,
      };
    case ReactiveTerminalKind.While:
      return {
        kind: ReactiveTerminalKind.While,
        test: cloneReactiveValue(reactiveTerminal.test),
        loopBlock: pinned(vecOf(reactiveTerminal.loopBlock.all().map(x => cloneReactiveStatement(x)))),
        id: reactiveTerminal.id,
        loc: reactiveTerminal.loc,
      };
    case ReactiveTerminalKind.For: {
      const update = reactiveTerminal.update;
      return {
        kind: ReactiveTerminalKind.For,
        init: cloneReactiveValue(reactiveTerminal.init),
        test: cloneReactiveValue(reactiveTerminal.test),
        update: update !== null ? cloneReactiveValue(update) : null,
        loopBlock: pinned(vecOf(reactiveTerminal.loopBlock.all().map(x => cloneReactiveStatement(x)))),
        id: reactiveTerminal.id,
        loc: reactiveTerminal.loc,
      };
    }
    case ReactiveTerminalKind.ForOf:
      return {
        kind: ReactiveTerminalKind.ForOf,
        init: cloneReactiveValue(reactiveTerminal.init),
        test: cloneReactiveValue(reactiveTerminal.test),
        loopBlock: pinned(vecOf(reactiveTerminal.loopBlock.all().map(x => cloneReactiveStatement(x)))),
        id: reactiveTerminal.id,
        loc: reactiveTerminal.loc,
      };
    case ReactiveTerminalKind.ForIn:
      return {
        kind: ReactiveTerminalKind.ForIn,
        init: cloneReactiveValue(reactiveTerminal.init),
        loopBlock: pinned(vecOf(reactiveTerminal.loopBlock.all().map(x => cloneReactiveStatement(x)))),
        id: reactiveTerminal.id,
        loc: reactiveTerminal.loc,
      };
    case ReactiveTerminalKind.If: {
      const alternate = reactiveTerminal.alternate;
      return {
        kind: ReactiveTerminalKind.If,
        test: pinned(reactiveTerminal.test.clone()),
        consequent: pinned(vecOf(reactiveTerminal.consequent.all().map(x => cloneReactiveStatement(x)))),
        alternate: alternate !== null ? pinned(vecOf(alternate.all().map(x => cloneReactiveStatement(x)))) : null,
        id: reactiveTerminal.id,
        loc: reactiveTerminal.loc,
      };
    }
    case ReactiveTerminalKind.Label:
      return {
        kind: ReactiveTerminalKind.Label,
        block: pinned(vecOf(reactiveTerminal.block.all().map(x => cloneReactiveStatement(x)))),
        id: reactiveTerminal.id,
      };
    case ReactiveTerminalKind.Try: {
      const handlerBinding = reactiveTerminal.handlerBinding;
      return {
        kind: ReactiveTerminalKind.Try,
        block: pinned(vecOf(reactiveTerminal.block.all().map(x => cloneReactiveStatement(x)))),
        handlerBinding: handlerBinding !== null ? pinned(handlerBinding.clone()) : null,
        handler: pinned(vecOf(reactiveTerminal.handler.all().map(x => cloneReactiveStatement(x)))),
        handlerLoc: reactiveTerminal.handlerLoc,
        handlerBodyLoc: reactiveTerminal.handlerBodyLoc,
        id: reactiveTerminal.id,
        loc: reactiveTerminal.loc,
      };
    }
  }
}

function cloneReactiveValue(reactiveValue: ReactiveValue): ReactiveValue {
  switch (reactiveValue.kind) {
    case ReactiveValueKind.Instruction:
      return { kind: ReactiveValueKind.Instruction, value: cloneInstructionValue(reactiveValue.value) };
    case ReactiveValueKind.LogicalExpression:
      return {
        kind: ReactiveValueKind.LogicalExpression,
        operator: reactiveValue.operator,
        left: boxed<ReactiveValue>(cloneReactiveValue(reactiveValue.left.value)),
        right: boxed<ReactiveValue>(cloneReactiveValue(reactiveValue.right.value)),
      };
    case ReactiveValueKind.ConditionalExpression:
      return {
        kind: ReactiveValueKind.ConditionalExpression,
        test: boxed<ReactiveValue>(cloneReactiveValue(reactiveValue.test.value)),
        consequent: boxed<ReactiveValue>(cloneReactiveValue(reactiveValue.consequent.value)),
        alternate: boxed<ReactiveValue>(cloneReactiveValue(reactiveValue.alternate.value)),
      };
    case ReactiveValueKind.SequenceExpression:
      return {
        kind: ReactiveValueKind.SequenceExpression,
        instructions: pinned(
          recordsOver(recordsMade(reactiveValue.instructions.length, i => pinned(reactiveValue.instructions.room[i].clone()))),
        ),
        id: reactiveValue.id,
        value: boxed<ReactiveValue>(cloneReactiveValue(reactiveValue.value.value)),
      };
    case ReactiveValueKind.OptionalExpression:
      return {
        kind: ReactiveValueKind.OptionalExpression,
        value: boxed<ReactiveValue>(cloneReactiveValue(reactiveValue.value.value)),
        optional: reactiveValue.optional,
      };
  }
}

export function getTargetOfReactiveTerminal(reactiveTerminal: ReactiveTerminal): u32 {
  switch (reactiveTerminal.kind) {
    case ReactiveTerminalKind.Break:
    case ReactiveTerminalKind.Continue:
      return reactiveTerminal.target;
    default:
      unreachable();
  }
}

export function getValueOfReactiveValue(reactiveValue: ReactiveValue): InstructionValue {
  switch (reactiveValue.kind) {
    case ReactiveValueKind.Instruction:
      return reactiveValue.value;
    default:
      unreachable();
  }
}

export function withInitOfReactiveTerminal(reactiveTerminal: ReactiveTerminal, value: ReactiveValue): ReactiveTerminal {
  switch (reactiveTerminal.kind) {
    case ReactiveTerminalKind.For:
      return {
        kind: ReactiveTerminalKind.For,
        init: value,
        test: reactiveTerminal.test,
        update: reactiveTerminal.update,
        loopBlock: reactiveTerminal.loopBlock,
        id: reactiveTerminal.id,
        loc: reactiveTerminal.loc,
      };
    case ReactiveTerminalKind.ForOf:
      return {
        kind: ReactiveTerminalKind.ForOf,
        init: value,
        test: reactiveTerminal.test,
        loopBlock: reactiveTerminal.loopBlock,
        id: reactiveTerminal.id,
        loc: reactiveTerminal.loc,
      };
    case ReactiveTerminalKind.ForIn:
      return {
        kind: ReactiveTerminalKind.ForIn,
        init: value,
        loopBlock: reactiveTerminal.loopBlock,
        id: reactiveTerminal.id,
        loc: reactiveTerminal.loc,
      };
    default:
      unreachable();
  }
}

export function withTargetOfReactiveTerminal(reactiveTerminal: ReactiveTerminal, value: u32): ReactiveTerminal {
  switch (reactiveTerminal.kind) {
    case ReactiveTerminalKind.Break:
      return {
        kind: ReactiveTerminalKind.Break,
        target: value,
        id: reactiveTerminal.id,
        targetKind: reactiveTerminal.targetKind,
        loc: reactiveTerminal.loc,
      };
    case ReactiveTerminalKind.Continue:
      return {
        kind: ReactiveTerminalKind.Continue,
        target: value,
        id: reactiveTerminal.id,
        targetKind: reactiveTerminal.targetKind,
        loc: reactiveTerminal.loc,
      };
    default:
      unreachable();
  }
}

export function withTestOfReactiveTerminal(reactiveTerminal: ReactiveTerminal, value: ReactiveValue): ReactiveTerminal {
  switch (reactiveTerminal.kind) {
    case ReactiveTerminalKind.DoWhile:
      return {
        kind: ReactiveTerminalKind.DoWhile,
        loopBlock: reactiveTerminal.loopBlock,
        test: value,
        id: reactiveTerminal.id,
        loc: reactiveTerminal.loc,
      };
    case ReactiveTerminalKind.While:
      return {
        kind: ReactiveTerminalKind.While,
        test: value,
        loopBlock: reactiveTerminal.loopBlock,
        id: reactiveTerminal.id,
        loc: reactiveTerminal.loc,
      };
    case ReactiveTerminalKind.For:
      return {
        kind: ReactiveTerminalKind.For,
        init: reactiveTerminal.init,
        test: value,
        update: reactiveTerminal.update,
        loopBlock: reactiveTerminal.loopBlock,
        id: reactiveTerminal.id,
        loc: reactiveTerminal.loc,
      };
    case ReactiveTerminalKind.ForOf:
      return {
        kind: ReactiveTerminalKind.ForOf,
        init: reactiveTerminal.init,
        test: value,
        loopBlock: reactiveTerminal.loopBlock,
        id: reactiveTerminal.id,
        loc: reactiveTerminal.loc,
      };
    default:
      unreachable();
  }
}

export function withUpdateOfReactiveTerminal(reactiveTerminal: ReactiveTerminal, value: ReactiveValue | null): ReactiveTerminal {
  switch (reactiveTerminal.kind) {
    case ReactiveTerminalKind.For:
      return {
        kind: ReactiveTerminalKind.For,
        init: reactiveTerminal.init,
        test: reactiveTerminal.test,
        update: value,
        loopBlock: reactiveTerminal.loopBlock,
        id: reactiveTerminal.id,
        loc: reactiveTerminal.loc,
      };
    default:
      unreachable();
  }
}

/**
 * Tree representation of a compiled function, converted from the CFG-based HIR.
 * TS: ReactiveFunction in HIR.ts
 */
export class ReactiveFunction implements Value {
  constructor(
    readonly loc: SourceLocation | null,
    readonly id: string | null,
    readonly params: Inline<Pinned<Vec<ParamPattern>>>,
    readonly generator: boolean,
    readonly isAsync: boolean,
    readonly body: Inline<Pinned<Vec<ReactiveStatement>>>,
    readonly directives: Inline<Pinned<Vec<string>>>,
  ) {}
}

/** TS: ReactiveStatement (discriminated union with 'kind' field) */
export const enum ReactiveStatementKind {
  Instruction,
  Terminal,
  Scope,
  PrunedScope,
}
export type ReactiveStatement =
  | { readonly kind: ReactiveStatementKind.Instruction; readonly value: Pinned<ReactiveInstruction> }
  | { readonly kind: ReactiveStatementKind.Terminal; readonly value: Pinned<ReactiveTerminalStatement> }
  | { readonly kind: ReactiveStatementKind.Scope; readonly value: Pinned<ReactiveScopeBlock> }
  | { readonly kind: ReactiveStatementKind.PrunedScope; readonly value: Pinned<PrunedReactiveScopeBlock> };

/** TS: ReactiveInstruction */
export class ReactiveInstruction implements Value {
  constructor(
    public id: EvaluationOrder,
    public lvalue: Pinned<Place> | null,
    public value: ReactiveValue,
    public loc: SourceLocation | null,
  ) {}

  moved(): ReactiveInstruction {
    return new ReactiveInstruction(this.id, this.lvalue, this.value, this.loc);
  }

  become(this: Pinned<ReactiveInstruction>, other: ReactiveInstruction): void {
    this.id = other.id;
    this.lvalue = other.lvalue;
    this.value = other.value;
    this.loc = other.loc;
  }

  clone(this: Pinned<ReactiveInstruction>): ReactiveInstruction {
    const lvalue = this.lvalue;
    return new ReactiveInstruction(this.id, lvalue !== null ? lvalue.clone() : null, cloneReactiveValue(this.value), this.loc);
  }
}

/**
 * Extends InstructionValue with compound expression types that were
 * separate blocks+terminals in HIR but become nested expressions here.
 * TS: ReactiveValue = InstructionValue | ReactiveLogicalValue | ...
 */
export const enum ReactiveValueKind {
  /** All ~35 base instruction value kinds */
  Instruction,
  /** TS: ReactiveLogicalValue */
  LogicalExpression,
  /** TS: ReactiveTernaryValue */
  ConditionalExpression,
  /** TS: ReactiveSequenceValue */
  SequenceExpression,
  /** TS: ReactiveOptionalCallValue */
  OptionalExpression,
}
export type ReactiveValue =
  | { readonly kind: ReactiveValueKind.Instruction; readonly value: InstructionValue }
  | {
      readonly kind: ReactiveValueKind.LogicalExpression;
      readonly operator: LogicalOperator;
      readonly left: Gc<Ref<ReactiveValue>>;
      readonly right: Gc<Ref<ReactiveValue>>;
    }
  | {
      readonly kind: ReactiveValueKind.ConditionalExpression;
      readonly test: Gc<Ref<ReactiveValue>>;
      readonly consequent: Gc<Ref<ReactiveValue>>;
      readonly alternate: Gc<Ref<ReactiveValue>>;
    }
  | {
      readonly kind: ReactiveValueKind.SequenceExpression;
      readonly instructions: Pinned<Records<ReactiveInstruction>>;
      readonly id: EvaluationOrder;
      readonly value: Gc<Ref<ReactiveValue>>;
    }
  | { readonly kind: ReactiveValueKind.OptionalExpression; readonly value: Gc<Ref<ReactiveValue>>; readonly optional: boolean };

export class ReactiveTerminalStatement implements Value {
  constructor(
    public terminal: ReactiveTerminal,
    public label: ReactiveLabel | null,
  ) {}

  clone(this: Pinned<ReactiveTerminalStatement>): ReactiveTerminalStatement {
    return new ReactiveTerminalStatement(cloneReactiveTerminal(this.terminal), this.label);
  }
}

export class ReactiveLabel implements Value {
  constructor(
    readonly id: BlockId,
    readonly implicit: boolean,
  ) {}

  withImplicit(value: boolean): ReactiveLabel {
    "use inline";
    return new ReactiveLabel(this.id, value);
  }

  withId(value: BlockId): ReactiveLabel {
    "use inline";
    return new ReactiveLabel(value, this.implicit);
  }
}

export const enum ReactiveTerminalTargetKind {
  Implicit,
  Labeled,
  Unlabeled,
}

export const enum ReactiveTerminalKind {
  Break,
  Continue,
  Return,
  Throw,
  Switch,
  DoWhile,
  While,
  For,
  ForOf,
  ForIn,
  If,
  Label,
  Try,
}
export type ReactiveTerminal =
  | {
      readonly kind: ReactiveTerminalKind.Break;
      readonly target: BlockId;
      readonly id: EvaluationOrder;
      readonly targetKind: ReactiveTerminalTargetKind;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: ReactiveTerminalKind.Continue;
      readonly target: BlockId;
      readonly id: EvaluationOrder;
      readonly targetKind: ReactiveTerminalTargetKind;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: ReactiveTerminalKind.Return;
      readonly value: Pinned<Place>;
      readonly id: EvaluationOrder;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: ReactiveTerminalKind.Throw;
      readonly value: Pinned<Place>;
      readonly id: EvaluationOrder;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: ReactiveTerminalKind.Switch;
      readonly test: Pinned<Place>;
      readonly cases: Pinned<Records<ReactiveSwitchCase>>;
      readonly id: EvaluationOrder;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: ReactiveTerminalKind.DoWhile;
      readonly loopBlock: Pinned<Vec<ReactiveStatement>>;
      readonly test: ReactiveValue;
      readonly id: EvaluationOrder;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: ReactiveTerminalKind.While;
      readonly test: ReactiveValue;
      readonly loopBlock: Pinned<Vec<ReactiveStatement>>;
      readonly id: EvaluationOrder;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: ReactiveTerminalKind.For;
      readonly init: ReactiveValue;
      readonly test: ReactiveValue;
      readonly update: ReactiveValue | null;
      readonly loopBlock: Pinned<Vec<ReactiveStatement>>;
      readonly id: EvaluationOrder;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: ReactiveTerminalKind.ForOf;
      readonly init: ReactiveValue;
      readonly test: ReactiveValue;
      readonly loopBlock: Pinned<Vec<ReactiveStatement>>;
      readonly id: EvaluationOrder;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: ReactiveTerminalKind.ForIn;
      readonly init: ReactiveValue;
      readonly loopBlock: Pinned<Vec<ReactiveStatement>>;
      readonly id: EvaluationOrder;
      readonly loc: SourceLocation | null;
    }
  | {
      readonly kind: ReactiveTerminalKind.If;
      readonly test: Pinned<Place>;
      readonly consequent: Pinned<Vec<ReactiveStatement>>;
      readonly alternate: Pinned<Vec<ReactiveStatement>> | null;
      readonly id: EvaluationOrder;
      readonly loc: SourceLocation | null;
    }
  | { readonly kind: ReactiveTerminalKind.Label; readonly block: Pinned<Vec<ReactiveStatement>>; readonly id: EvaluationOrder }
  | {
      readonly kind: ReactiveTerminalKind.Try;
      readonly block: Pinned<Vec<ReactiveStatement>>;
      readonly handlerBinding: Pinned<Place> | null;
      readonly handler: Pinned<Vec<ReactiveStatement>>;
      readonly handlerLoc: SourceLocation | null;
      readonly handlerBodyLoc: SourceLocation | null;
      readonly id: EvaluationOrder;
      readonly loc: SourceLocation | null;
    };

export class ReactiveSwitchCase implements Value {
  constructor(
    public test: Pinned<Place> | null,
    public block: Pinned<Vec<ReactiveStatement>> | null,
    public loc: SourceLocation | null,
  ) {}

  moved(): ReactiveSwitchCase {
    return new ReactiveSwitchCase(this.test, this.block, this.loc);
  }

  become(this: Pinned<ReactiveSwitchCase>, other: ReactiveSwitchCase): void {
    this.test = other.test;
    this.block = other.block;
    this.loc = other.loc;
  }

  clone(this: Pinned<ReactiveSwitchCase>): ReactiveSwitchCase {
    const test = this.test;
    const block = this.block;
    return new ReactiveSwitchCase(
      test !== null ? test.clone() : null,
      block !== null ? vecOf(block.all().map(x => cloneReactiveStatement(x))) : null,
      this.loc,
    );
  }
}

export class ReactiveScopeBlock implements Value {
  constructor(
    readonly scope: ScopeId,
    readonly instructions: Inline<Pinned<Vec<ReactiveStatement>>>,
  ) {}

  clone(this: Pinned<ReactiveScopeBlock>): ReactiveScopeBlock {
    return new ReactiveScopeBlock(this.scope, vecOf(this.instructions.all().map(x => cloneReactiveStatement(x))));
  }
}

export class PrunedReactiveScopeBlock implements Value {
  constructor(
    readonly scope: ScopeId,
    readonly instructions: Inline<Pinned<Vec<ReactiveStatement>>>,
  ) {}

  clone(this: Pinned<PrunedReactiveScopeBlock>): PrunedReactiveScopeBlock {
    return new PrunedReactiveScopeBlock(this.scope, vecOf(this.instructions.all().map(x => cloneReactiveStatement(x))));
  }
}

// From src/react_compiler/hir/reactive.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
