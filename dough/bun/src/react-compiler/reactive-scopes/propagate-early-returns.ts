"use on demand";
"use among threads";
import { failureOf } from "../../../rust/core.ts";
import { pinned, vecOf } from "../../../rust/vec.ts";
import { letters } from "dough";
import { REF_NONE } from "../../ast/index.ts";
import { type SourceLocation, ThrownCompilerError } from "../diagnostics/index.ts";
import type { Environment } from "../hir/environment.ts";
import {
  type BlockId,
  Effect,
  type IdentifierId,
  InstructionKind,
  InstructionValueKind,
  LValue,
  NonLocalBinding,
  NonLocalKindTag,
  Place,
  ReactiveScopeDeclaration,
  ReactiveScopeEarlyReturn,
} from "../hir/index.ts";
import {
  type ReactiveFunction,
  ReactiveInstruction,
  ReactiveLabel,
  type ReactiveScopeBlock,
  ReactiveStatementKind,
  ReactiveTerminalKind,
  ReactiveTerminalStatement,
  ReactiveTerminalTargetKind,
  ReactiveValueKind,
} from "../hir/reactive.ts";
import {
  ReactiveFunctionTransformTraverseScope,
  ReactiveFunctionTransformVisitTerminal,
  type Transformed,
  TransformedKind,
  transformReactiveFunction,
} from "./visitors.ts";

/**
 * Propagate early return semantics through reactive scopes.
 * TS: `propagateEarlyReturns`
 */
export function propagateEarlyReturns(func: Pinned<ReactiveFunction>, env: Pinned<Environment>): void {
  const transform = pinned(new Transform(env));
  const state = pinned(new State(false, null));
  // The TS version doesn't produce errors from this pass, so we ignore the Result.
  failureOf(() => transformReactiveFunction(func, transform, state), ThrownCompilerError);
}

class EarlyReturnInfo implements Value {
  constructor(
    readonly value: IdentifierId,
    readonly loc: SourceLocation | null,
    readonly label: BlockId,
  ) {}
}

class State implements Value {
  constructor(
    public withinReactiveScope: boolean,
    public earlyReturnValue: EarlyReturnInfo | null,
  ) {}
}

/** TS: `class Transform extends ReactiveFunctionTransform<State>` */
class Transform implements Value {
  constructor(public env: Pinned<Environment>) {}

  reactiveFunctionTransformEnv(this: Pinned<Transform>): Pinned<Environment> {
    return this.env;
  }

  /** TS: `override visitScope` */
  visitScope(this: Pinned<Transform>, scopeBlock: Pinned<ReactiveScopeBlock>, parentState: Pinned<State>): void {
    const scopeId = scopeBlock.scope;
    // Exit early if an earlier pass has already created an early return
    if (this.env.scopes.room[scopeId].earlyReturnValue !== null) return;
    const innerState = pinned(new State(true, parentState.earlyReturnValue));
    ReactiveFunctionTransformTraverseScope(this, scopeBlock, innerState);
    const earlyReturnValue = innerState.earlyReturnValue;
    if (earlyReturnValue !== null) {
      if (!parentState.withinReactiveScope) {
        // This is the outermost scope wrapping an early return
        applyEarlyReturnToScope(scopeBlock, this.env, earlyReturnValue);
      } else {
        // Not outermost — bubble up
        parentState.earlyReturnValue = earlyReturnValue as EarlyReturnInfo | null;
      }
    }
  }

  /** TS: `override transformTerminal` */
  transformTerminal(this: Pinned<Transform>, stmt: Pinned<ReactiveTerminalStatement>, state: Pinned<State>): Transformed {
    if (state.withinReactiveScope) {
      const terminal = stmt.terminal;
      if (terminal.kind === ReactiveTerminalKind.Return) {
        const value = terminal.value;
        const loc = value.loc;
        const existing = state.earlyReturnValue;
        let earlyReturnValue: EarlyReturnInfo;
        if (existing !== null) {
          earlyReturnValue = existing;
        } else {
          // Create a new early return identifier
          const identifierId = createTemporaryPlaceId(this.env, loc);
          this.env.promoteTemporary(identifierId);
          const label = this.env.nextBlockId();
          earlyReturnValue = new EarlyReturnInfo(identifierId, loc, label);
        }
        state.earlyReturnValue = earlyReturnValue;
        const returnValue = pinned(value.clone());
        // StoreLocal: reassign the early return value
        // Break to the label
        return {
          kind: TransformedKind.ReplaceMany,
          value: pinned(
            vecOf([
              {
                kind: ReactiveStatementKind.Instruction,
                value: new ReactiveInstruction(
                  /* id */ 0,
                  /* lvalue */ null,
                  {
                    kind: ReactiveValueKind.Instruction,
                    value: {
                      kind: InstructionValueKind.StoreLocal,
                      lvalue: new LValue(
                        new Place(/* identifier */ earlyReturnValue.value, Effect.Capture, /* reactive */ true, loc),
                        InstructionKind.Reassign,
                      ),
                      value: returnValue,
                      typeAnnotation: null,
                      loc,
                    },
                  },
                  loc,
                ),
              },
              {
                kind: ReactiveStatementKind.Terminal,
                value: new ReactiveTerminalStatement(
                  {
                    kind: ReactiveTerminalKind.Break,
                    target: earlyReturnValue.label,
                    id: 0,
                    targetKind: ReactiveTerminalTargetKind.Labeled,
                    loc,
                  },
                  null,
                ),
              },
            ]),
          ),
        };
      }
    }
    // Default: traverse into the terminal's sub-blocks
    ReactiveFunctionTransformVisitTerminal(this, stmt, state);
    return { kind: TransformedKind.Keep };
  }
}

function applyEarlyReturnToScope(scopeBlock: Pinned<ReactiveScopeBlock>, env: Pinned<Environment>, earlyReturn: EarlyReturnInfo): void {
  const scopeId = scopeBlock.scope;
  const loc = earlyReturn.loc;
  // Set early return value on the scope
  env.scopes.room[scopeId].earlyReturnValue = new ReactiveScopeEarlyReturn(earlyReturn.value, earlyReturn.loc, earlyReturn.label);
  // Add the early return identifier as a scope declaration
  env.scopes.room[scopeId].declarations.push([earlyReturn.value, new ReactiveScopeDeclaration(earlyReturn.value, scopeId)]);
  const sentinelTemp = createTemporaryPlaceId(env, loc);
  const originalInstructions = pinned(scopeBlock.instructions.taken());
  // GeneratedSource
  // StoreLocal: let earlyReturnValue = sentinel
  // GeneratedSource
  // Label terminal wrapping the original instructions
  // GeneratedSource
  scopeBlock.instructions.become(
    vecOf([
      {
        kind: ReactiveStatementKind.Instruction,
        value: new ReactiveInstruction(
          /* id */ 0,
          /* lvalue */ new Place(/* identifier */ sentinelTemp, Effect.Unknown, /* reactive */ false, /* loc */ null),
          {
            kind: ReactiveValueKind.Instruction,
            value: {
              kind: InstructionValueKind.LoadGlobal,
              binding: new NonLocalBinding(REF_NONE, { kind: NonLocalKindTag.ModuleLocal, name: letters("$rc_early") }),
              loc,
            },
          },
          loc,
        ),
      },
      {
        kind: ReactiveStatementKind.Instruction,
        value: new ReactiveInstruction(
          /* id */ 0,
          /* lvalue */ null,
          {
            kind: ReactiveValueKind.Instruction,
            value: {
              kind: InstructionValueKind.StoreLocal,
              lvalue: new LValue(
                new Place(/* identifier */ earlyReturn.value, Effect.ConditionallyMutate, /* reactive */ true, loc),
                InstructionKind.Let,
              ),
              value: new Place(/* identifier */ sentinelTemp, Effect.Unknown, /* reactive */ false, /* loc */ null),
              typeAnnotation: null,
              loc,
            },
          },
          loc,
        ),
      },
      {
        kind: ReactiveStatementKind.Terminal,
        value: new ReactiveTerminalStatement(
          { kind: ReactiveTerminalKind.Label, block: originalInstructions, id: 0 },
          new ReactiveLabel(earlyReturn.label, false),
        ),
      },
    ]),
  );
}

function createTemporaryPlaceId(env: Pinned<Environment>, loc: SourceLocation | null): IdentifierId {
  "use inline";
  const id = env.nextIdentifierId();
  env.identifiers.room[id].loc = loc;
  return id;
}

// From src/react_compiler/reactive_scopes/propagate_early_returns.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
