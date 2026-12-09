"use on demand";
"use among threads";
import { Vec, pinned } from "../../../rust/vec.ts";
import "../../model/rustc-hash.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { ThrownCompilerError, coldInvariant, coldTodo } from "../diagnostics/index.ts";
import type { Environment } from "../hir/environment.ts";
import { IdMap } from "../hir/id-map.ts";
import {
  type EvaluationOrder,
  type IdentifierId,
  InstructionKind,
  InstructionValueKind,
  OfIdentifierId,
  type Place,
  instructionKindUnhoisted,
} from "../hir/index.ts";
import { type ReactiveFunction, type ReactiveInstruction, type ReactiveScopeBlock, ReactiveValueKind } from "../hir/reactive.ts";
import {
  ReactiveFunctionTransformTraverseScope,
  ReactiveFunctionTransformVisitInstruction,
  type Transformed,
  TransformedKind,
  transformReactiveFunction,
} from "./visitors.ts";

/**
 * Prunes DeclareContexts lowered for HoistedConsts and transforms any
 * references back to their original instruction kind.
 * TS: `pruneHoistedContexts`
 */
export function pruneHoistedContexts(func: Pinned<ReactiveFunction>, env: Pinned<Environment>): void {
  const transform = pinned(new Transform(env));
  const state = pinned(new VisitorState(new Vec<Pinned<HashSet<IdentifierId, typeof OfIdentifierId>>>(), IdMap.new()));
  transformReactiveFunction(func, transform, state);
}

const enum UninitializedKindTag {
  UnknownKind,
  Func,
}
type UninitializedKind =
  | { readonly kind: UninitializedKindTag.UnknownKind }
  | { readonly kind: UninitializedKindTag.Func; readonly definition: IdentifierId | null };

class VisitorState implements Value {
  constructor(
    readonly activeScopes: Inline<Pinned<Vec<Pinned<HashSet<IdentifierId, typeof OfIdentifierId>>>>>,
    readonly uninitialized: Inline<Pinned<IdMap<IdentifierId, UninitializedKind>>>,
  ) {}

  findInActiveScopes(this: Pinned<VisitorState>, id: IdentifierId): boolean {
    for (const scope of this.activeScopes.all()) {
      if (scope.has(id)) return true;
    }
    return false;
  }
}

class Transform implements Value {
  constructor(public env: Pinned<Environment>) {}

  reactiveFunctionTransformEnv(this: Pinned<Transform>): Pinned<Environment> {
    return this.env;
  }

  visitScope(this: Pinned<Transform>, scope: Pinned<ReactiveScopeBlock>, state: Pinned<VisitorState>): void {
    const scopeData = this.env.scopes.room[scope.scope];
    const all = scopeData.declarations.all();
    const set = pinned(HashSet.default2<IdentifierId, typeof OfIdentifierId>(OfIdentifierId));
    for (const [id] of all) set.insert(id);
    // Add declared but not initialized variables
    const reactiveScopeDeclarations = scopeData.declarations.all();
    for (const [, decl] of reactiveScopeDeclarations) {
      state.uninitialized.insert(decl.identifier, { kind: UninitializedKindTag.UnknownKind });
    }
    state.activeScopes.push(set);
    ReactiveFunctionTransformTraverseScope(this, scope, state);
    if (state.activeScopes.length > 0) state.activeScopes.pop();
    // Clean up uninitialized after scope
    const scopeData2 = this.env.scopes.room[scope.scope];
    const reactiveScopeDeclarations2 = scopeData2.declarations.all();
    for (const [, decl] of reactiveScopeDeclarations2) state.uninitialized.remove(decl.identifier);
  }

  visitPlace(this: Pinned<Transform>, id: EvaluationOrder, place: Pinned<Place>, state: Pinned<VisitorState>): void {
    const kind = state.uninitialized.get(place.identifier);
    if (kind !== null) {
      if (kind.kind === UninitializedKindTag.Func) {
        if (kind.definition !== place.identifier)
          throw new ThrownCompilerError(coldTodo("[PruneHoistedContexts] Rewrite hoisted function references", place.loc));
      }
    }
  }

  transformInstruction(this: Pinned<Transform>, instruction: Pinned<ReactiveInstruction>, state: Pinned<VisitorState>): Transformed {
    // Remove hoisted declarations to preserve TDZ
    const x = instruction.value;
    if (x.kind === ReactiveValueKind.Instruction && x.value.kind === InstructionValueKind.DeclareContext) {
      const lvalue = x.value.lvalue;
      const maybeNonHoisted = instructionKindUnhoisted(lvalue.kind);
      if (maybeNonHoisted !== null) {
        if (maybeNonHoisted === InstructionKind.Function && state.uninitialized.containsKey(lvalue.place.identifier)) {
          state.uninitialized.insert(lvalue.place.identifier, { kind: UninitializedKindTag.Func, definition: null });
        }
        return { kind: TransformedKind.Remove };
      }
    }
    const instructionX = instruction.value;
    if (instructionX.kind === ReactiveValueKind.Instruction && instructionX.value.kind === InstructionValueKind.StoreContext) {
      const lvalue = instructionX.value.lvalue;
      if (lvalue.kind !== InstructionKind.Reassign) {
        const lvalueId = lvalue.place.identifier;
        const isDeclaredByScope = state.findInActiveScopes(lvalueId);
        if (isDeclaredByScope) {
          if ((lvalue.kind as InstructionKind) === InstructionKind.Let || (lvalue.kind as InstructionKind) === InstructionKind.Const) {
            lvalue.kind = InstructionKind.Reassign;
          } else if ((lvalue.kind as InstructionKind) === InstructionKind.Function) {
            const kind = state.uninitialized.get(lvalueId);
            if (kind !== null) {
              if (kind.kind !== UninitializedKindTag.Func)
                throw new ThrownCompilerError(coldInvariant("[PruneHoistedContexts] Unexpected hoisted function", null, instruction.loc));
              // References to hoisted functions are now "safe" as
              // variable assignments have finished.
              state.uninitialized.remove(lvalueId);
            }
          } else {
            throw new ThrownCompilerError(coldTodo("[PruneHoistedContexts] Unexpected kind", instruction.loc));
          }
        }
      }
    }
    ReactiveFunctionTransformVisitInstruction(this, instruction, state);
    return { kind: TransformedKind.Keep };
  }
}

// From src/react_compiler/reactive_scopes/prune_hoisted_contexts.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
