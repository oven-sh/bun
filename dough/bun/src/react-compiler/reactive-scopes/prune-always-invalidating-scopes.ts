"use on demand";
"use among threads";
import { Ref } from "../../../rust/core.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import type { Environment } from "../hir/environment.ts";
import { IdBitSet } from "../hir/id-map.ts";
import { type IdentifierId, InstructionValueKind } from "../hir/index.ts";
import {
  PrunedReactiveScopeBlock,
  type ReactiveFunction,
  type ReactiveInstruction,
  type ReactiveScopeBlock,
  ReactiveStatementKind,
  ReactiveValueKind,
} from "../hir/reactive.ts";
import {
  ReactiveFunctionTransformVisitInstruction,
  ReactiveFunctionTransformVisitScope,
  type Transformed,
  TransformedKind,
  transformReactiveFunction,
} from "./visitors.ts";

/**
 * Prunes scopes that always invalidate because they depend on unmemoized
 * always-invalidating values.
 * TS: `pruneAlwaysInvalidatingScopes`
 */
export function pruneAlwaysInvalidatingScopes(func: Pinned<ReactiveFunction>, env: Pinned<Environment>): void {
  const transform = pinned(new Transform(env, IdBitSet.new(), IdBitSet.new()));
  // withinScope
  let state: boolean = false;
  const ref = new Ref<boolean>(state);
  try {
    transformReactiveFunction(func, transform, ref);
  } finally {
    state = ref.value;
  }
}

class Transform implements Value {
  constructor(
    readonly env: Pinned<Environment>,
    readonly alwaysInvalidatingValues: Inline<Pinned<IdBitSet<IdentifierId>>>,
    readonly unmemoizedValues: Inline<Pinned<IdBitSet<IdentifierId>>>,
  ) {}

  reactiveFunctionTransformEnv(this: Pinned<Transform>): Pinned<Environment> {
    return this.env;
  }

  transformInstruction(this: Pinned<Transform>, instruction: Pinned<ReactiveInstruction>, withinScope: Ref<boolean>): Transformed {
    ReactiveFunctionTransformVisitInstruction<Pinned<Transform>, Ref<boolean>>(this, instruction, withinScope);
    const { lvalue, value: x } = instruction;
    matched: {
      switch (x.kind) {
        case ReactiveValueKind.Instruction: {
          const x2 = x.value;
          switch (x2.kind) {
            case InstructionValueKind.ArrayExpression:
            case InstructionValueKind.ObjectExpression:
            case InstructionValueKind.JsxExpression:
            case InstructionValueKind.JsxFragment:
            case InstructionValueKind.NewExpression:
              if (lvalue !== null) {
                this.alwaysInvalidatingValues.insert(lvalue.identifier);
                if (!withinScope.value) this.unmemoizedValues.insert(lvalue.identifier);
              }
              break matched;
            case InstructionValueKind.StoreLocal: {
              const { value: storeValue, lvalue: storeLvalue } = x2;
              if (this.alwaysInvalidatingValues.contains(storeValue.identifier))
                this.alwaysInvalidatingValues.insert(storeLvalue.place.identifier);
              if (this.unmemoizedValues.contains(storeValue.identifier)) this.unmemoizedValues.insert(storeLvalue.place.identifier);
              break matched;
            }
            case InstructionValueKind.LoadLocal: {
              const place = x2.place;
              if (lvalue !== null) {
                if (this.alwaysInvalidatingValues.contains(place.identifier)) this.alwaysInvalidatingValues.insert(lvalue.identifier);
                if (this.unmemoizedValues.contains(place.identifier)) this.unmemoizedValues.insert(lvalue.identifier);
              }
              break matched;
            }
          }
          break;
        }
      }
    }
    return { kind: TransformedKind.Keep };
  }

  transformScope(this: Pinned<Transform>, scope: Pinned<ReactiveScopeBlock>, withinScope: Ref<boolean>): Transformed {
    let withinScope2: boolean = true;
    const ref = new Ref<boolean>(withinScope2);
    try {
      ReactiveFunctionTransformVisitScope<Pinned<Transform>, Ref<boolean>>(this, scope, ref);
    } finally {
      withinScope2 = ref.value;
    }
    const scopeId = scope.scope;
    const scopeData = this.env.scopes.room[scopeId];
    for (const dependency of scopeData.dependencies.all()) {
      if (this.unmemoizedValues.contains(dependency.identifier)) {
        // This scope depends on an always-invalidating value, prune it
        // Propagate always-invalidating and unmemoized to declarations/reassignments
        const reactiveScopeDeclarations = scopeData.declarations.all();
        const declIds = pinned(new Vec<u32>());
        declIds.reserve(reactiveScopeDeclarations.length);
        for (const [, decl] of reactiveScopeDeclarations) declIds.push(decl.identifier);
        for (const id of declIds.all()) if (this.alwaysInvalidatingValues.contains(id)) this.unmemoizedValues.insert(id);
        for (const id of scopeData.reassignments.all()) if (this.alwaysInvalidatingValues.contains(id)) this.unmemoizedValues.insert(id);
        const scope2 = scope.scope;
        const x = pinned(scope.instructions.taken());
        return {
          kind: TransformedKind.Replace,
          value: { kind: ReactiveStatementKind.PrunedScope, value: new PrunedReactiveScopeBlock(scope2, x.moved()) },
        };
      }
    }
    return { kind: TransformedKind.Keep };
  }
}

// From src/react_compiler/reactive_scopes/prune_always_invalidating_scopes.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
