"use on demand";
"use among threads";
import { pinned } from "../../../rust/vec.ts";
import type { Environment } from "../hir/environment.ts";
import type { ReactiveScope, ScopeId } from "../hir/index.ts";
import {
  PrunedReactiveScopeBlock,
  type ReactiveFunction,
  type ReactiveScopeBlock,
  ReactiveStatementKind,
  ReactiveTerminalKind,
  type ReactiveTerminalStatement,
} from "../hir/reactive.ts";
import {
  ReactiveFunctionTransformTraverseTerminal,
  ReactiveFunctionTransformVisitScope,
  type Transformed,
  TransformedKind,
  transformReactiveFunction,
} from "./visitors.ts";

class State implements Value {
  constructor(public hasReturnStatement: boolean) {}
}

/**
 * Converts scopes without outputs into pruned-scopes (regular blocks).
 * TS: `pruneUnusedScopes`
 */
export function pruneUnusedScopes(func: Pinned<ReactiveFunction>, env: Pinned<Environment>): void {
  "use inline";
  const transform = pinned(new Transform(env));
  const state = pinned(new State(false));
  transformReactiveFunction(func, transform, state);
}

class Transform implements Value {
  constructor(public env: Pinned<Environment>) {}

  reactiveFunctionTransformEnv(this: Pinned<Transform>): Pinned<Environment> {
    return this.env;
  }

  visitTerminal(this: Pinned<Transform>, stmt: Pinned<ReactiveTerminalStatement>, state: Pinned<State>): void {
    "use inline";
    ReactiveFunctionTransformTraverseTerminal(this, stmt, state);
    if (stmt.terminal.kind === ReactiveTerminalKind.Return) state.hasReturnStatement = true;
  }

  transformScope(this: Pinned<Transform>, scope: Pinned<ReactiveScopeBlock>, state: Pinned<State>): Transformed {
    const scopeState = pinned(new State(false));
    ReactiveFunctionTransformVisitScope(this, scope, scopeState);
    const scopeId = scope.scope;
    const scopeData = this.env.scopes.room[scopeId];
    if (
      !scopeState.hasReturnStatement &&
      scopeData.reassignments.length === 0 &&
      (scopeData.declarations.length === 0 || !hasOwnDeclaration(scopeData, scopeId))
    ) {
      // Replace with pruned scope
      const scope2 = scope.scope;
      const x = pinned(scope.instructions.taken());
      return {
        kind: TransformedKind.Replace,
        value: { kind: ReactiveStatementKind.PrunedScope, value: new PrunedReactiveScopeBlock(scope2, x.moved()) },
      };
    }
    return { kind: TransformedKind.Keep };
  }
}

/**
 * Does the scope block declare any values of its own?
 * Returns false if all declarations are propagated from nested scopes.
 * TS: `hasOwnDeclaration`
 */
function hasOwnDeclaration(scopeData: Pinned<ReactiveScope>, scopeId: ScopeId): boolean {
  "use inline";
  const all = scopeData.declarations.all();
  for (const [, decl] of all) if (decl.scope === scopeId) return true;
  return false;
}

// From src/react_compiler/reactive_scopes/prune_unused_scopes.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
