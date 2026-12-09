"use on demand";
"use among threads";
import { Vec, pinned } from "../../../rust/vec.ts";
import type { Environment } from "../hir/environment.ts";
import { IdBitSet } from "../hir/id-map.ts";
import {
  type EvaluationOrder,
  type IdentifierId,
  InstructionValueKind,
  type Place,
  type Type,
  TypeCase,
  isPrimitiveType,
  isUseRefType,
} from "../hir/index.ts";
import {
  BUILT_IN_DISPATCH_ID,
  BUILT_IN_SET_ACTION_STATE_ID,
  BUILT_IN_SET_OPTIMISTIC_ID,
  BUILT_IN_SET_STATE_ID,
  BUILT_IN_START_TRANSITION_ID,
} from "../hir/object-shape.ts";
import {
  type PrunedReactiveScopeBlock,
  type ReactiveFunction,
  type ReactiveInstruction,
  type ReactiveScopeBlock,
  type ReactiveStatement,
  type ReactiveTerminalStatement,
  ReactiveValueKind,
} from "../hir/reactive.ts";
import { patternOperands } from "../hir/visitors.ts";
import {
  ReactiveFunctionTransformTraverseInstruction,
  ReactiveFunctionTransformTraverseScope,
  ReactiveFunctionVisitorTraverseBlock,
  ReactiveFunctionVisitorTraversePrunedScope,
  ReactiveFunctionVisitorVisitBlock,
  ReactiveFunctionVisitorVisitInstruction,
  ReactiveFunctionVisitorVisitScope,
  ReactiveFunctionVisitorVisitTerminal,
  reactiveFunctionVisitorTraverseInstruction_CollectVisitor2,
  reactiveFunctionVisitorTraverseTerminal_CollectVisitor2,
  reactiveFunctionVisitorVisitBlock_CollectVisitor2,
  transformReactiveFunction,
  visitReactiveFunction,
} from "./visitors.ts";

/**
 * Collects identifiers that are reactive.
 * TS: `collectReactiveIdentifiers`
 */
function collectReactiveIdentifiers(func: Pinned<ReactiveFunction>, env: Pinned<Environment>): IdBitSet<IdentifierId> {
  "use inline";
  const visitor = new CollectVisitor(env);
  const state = pinned(IdBitSet.new<IdentifierId>());
  visitReactiveFunction(func, visitor, state, reactiveFunctionVisitorVisitBlock_CollectVisitor2);
  return state.moved();
}

export class CollectVisitor implements Value {
  constructor(readonly env: Pinned<Environment>) {}

  reactiveFunctionVisitorEnv(): Pinned<Environment> {
    return this.env;
  }

  visitLvalue(id: EvaluationOrder, lvalue: Pinned<Place>, state: Pinned<IdBitSet<IdentifierId>>): void {
    "use inline";
    // Visitors don't visit lvalues as places by default, but we want to visit all places
    this.visitPlace(id, lvalue, state);
  }

  visitPlace(id: EvaluationOrder, place: Pinned<Place>, state: Pinned<IdBitSet<IdentifierId>>): void {
    if (place.reactive) state.insert(place.identifier);
  }

  visitPrunedScope(scope: Pinned<PrunedReactiveScopeBlock>, state: Pinned<IdBitSet<IdentifierId>>): void {
    ReactiveFunctionVisitorTraversePrunedScope(this, scope, state, OfCollectVisitor);
    const scopeData = this.env.scopes.room[scope.scope];
    const all = scopeData.declarations.all();
    for (const [id, decl] of all) {
      const identifier = this.env.identifiers.room[decl.identifier];
      const ty = this.env.types.room[identifier.type_];
      // Upstream `isStableRefType`: a useRef result is stable only if it
      // hasn't already been observed as reactive.
      const isStableRef = isUseRefType(ty) && !state.contains(id);
      if (!isPrimitiveType(ty) && !isStableRef) state.insert(id);
    }
  }
}

/** TS: `isStableType` */
function isStableType(ty: Type): boolean {
  return (
    isSetStateType(ty) ||
    isSetActionStateType(ty) ||
    isDispatcherType(ty) ||
    isUseRefType(ty) ||
    isStartTransitionType(ty) ||
    isSetOptimisticType(ty)
  );
}

function isSetStateType(ty: Type): boolean {
  "use inline";
  if (ty.kind === TypeCase.Function && ty.shapeId !== null) {
    if (ty.shapeId === BUILT_IN_SET_STATE_ID) return true;
  }
  return false;
}

function isSetActionStateType(ty: Type): boolean {
  "use inline";
  if (ty.kind === TypeCase.Function && ty.shapeId !== null) {
    if (ty.shapeId === BUILT_IN_SET_ACTION_STATE_ID) return true;
  }
  return false;
}

function isDispatcherType(ty: Type): boolean {
  "use inline";
  if (ty.kind === TypeCase.Function && ty.shapeId !== null) {
    if (ty.shapeId === BUILT_IN_DISPATCH_ID) return true;
  }
  return false;
}

function isStartTransitionType(ty: Type): boolean {
  "use inline";
  if (ty.kind === TypeCase.Function && ty.shapeId !== null) {
    if (ty.shapeId === BUILT_IN_START_TRANSITION_ID) return true;
  }
  return false;
}

function isSetOptimisticType(ty: Type): boolean {
  "use inline";
  if (ty.kind === TypeCase.Function && ty.shapeId !== null) {
    if (ty.shapeId === BUILT_IN_SET_OPTIMISTIC_ID) return true;
  }
  return false;
}

/**
 * Prunes dependencies that are guaranteed to be non-reactive.
 * TS: `pruneNonReactiveDependencies`
 */
export function pruneNonReactiveDependencies(func: Pinned<ReactiveFunction>, env: Pinned<Environment>): void {
  const reactiveIds = pinned(collectReactiveIdentifiers(func, env));
  const visitor = pinned(new PruneVisitor(env));
  transformReactiveFunction(func, visitor, reactiveIds);
}

class PruneVisitor implements Value {
  constructor(public env: Pinned<Environment>) {}

  reactiveFunctionTransformEnv(this: Pinned<PruneVisitor>): Pinned<Environment> {
    return this.env;
  }

  visitInstruction(this: Pinned<PruneVisitor>, instruction: Pinned<ReactiveInstruction>, state: Pinned<IdBitSet<IdentifierId>>): void {
    ReactiveFunctionTransformTraverseInstruction(this, instruction, state);
    const { lvalue, value: x } = instruction;
    switch (x.kind) {
      case ReactiveValueKind.Instruction: {
        const x2 = x.value;
        switch (x2.kind) {
          case InstructionValueKind.LoadLocal: {
            const place = x2.place;
            if (lvalue !== null) {
              if (state.contains(place.identifier)) state.insert(lvalue.identifier);
            }
            return;
          }
          case InstructionValueKind.StoreLocal: {
            const { value: storeValue, lvalue: storeLvalue } = x2;
            if (state.contains(storeValue.identifier)) {
              state.insert(storeLvalue.place.identifier);
              if (lvalue !== null) state.insert(lvalue.identifier);
            }
            return;
          }
          case InstructionValueKind.Destructure: {
            const { value: destrValue, lvalue: destrLvalue } = x2;
            if (state.contains(destrValue.identifier)) {
              const iterator = pinned(patternOperands(destrLvalue.pattern));
              for (let operand = iterator.next(); operand !== null; operand = iterator.next()) {
                const ident = this.env.identifiers.room[operand.identifier];
                const ty = this.env.types.room[ident.type_];
                if (isStableType(ty)) continue;
                state.insert(operand.identifier);
              }
              if (lvalue !== null) state.insert(lvalue.identifier);
            }
            return;
          }
          case InstructionValueKind.PropertyLoad: {
            const object = x2.object;
            if (lvalue !== null) {
              const ident = this.env.identifiers.room[lvalue.identifier];
              const ty = this.env.types.room[ident.type_];
              if (state.contains(object.identifier) && !isStableType(ty)) state.insert(lvalue.identifier);
            }
            return;
          }
          case InstructionValueKind.ComputedLoad: {
            const { object, property } = x2;
            if (lvalue !== null) {
              if (state.contains(object.identifier) || state.contains(property.identifier)) state.insert(lvalue.identifier);
            }
            return;
          }
        }
        break;
      }
    }
  }

  visitScope(this: Pinned<PruneVisitor>, scope: Pinned<ReactiveScopeBlock>, state: Pinned<IdBitSet<IdentifierId>>): void {
    ReactiveFunctionTransformTraverseScope(this, scope, state);
    const scopeId = scope.scope;
    const scopeData = this.env.scopes.room[scopeId];
    // Remove non-reactive dependencies
    // Not in upstream: `|| dep.reactive`, for a value that only a phi reads. No place in `state` has its identifier.
    scopeData.dependencies.retain(dep => state.contains(dep.identifier) || dep.reactive);
    // If any deps remain, mark all declarations and reassignments as reactive
    if (scopeData.dependencies.length !== 0) {
      const all = scopeData.declarations.all();
      const declIds = pinned(new Vec<u32>());
      declIds.reserve(all.length);
      for (const [, decl] of all) declIds.push(decl.identifier);
      for (const id of declIds.all()) state.insert(id);
      for (const id of scopeData.reassignments.all()) state.insert(id);
    }
  }
}

export class OfCollectVisitor {
  static visitBlock(self: CollectVisitor, block: Pinned<Vec<ReactiveStatement>>, state: Pinned<IdBitSet<IdentifierId>>): void {
    "use inline";
    return ReactiveFunctionVisitorVisitBlock<CollectVisitor, typeof OfCollectVisitor, Pinned<IdBitSet<IdentifierId>>>(
      self,
      block,
      state,
      OfCollectVisitor,
    );
  }

  static traverseBlock(self: CollectVisitor, block: Pinned<Vec<ReactiveStatement>>, state: Pinned<IdBitSet<IdentifierId>>): void {
    "use inline";
    return ReactiveFunctionVisitorTraverseBlock<CollectVisitor, typeof OfCollectVisitor, Pinned<IdBitSet<IdentifierId>>>(
      self,
      block,
      state,
      OfCollectVisitor,
    );
  }

  static visitInstruction(self: CollectVisitor, instruction: Pinned<ReactiveInstruction>, state: Pinned<IdBitSet<IdentifierId>>): void {
    "use inline";
    return ReactiveFunctionVisitorVisitInstruction<CollectVisitor, IdBitSet<IdentifierId>>(
      self,
      instruction,
      state,
      reactiveFunctionVisitorTraverseInstruction_CollectVisitor2,
    );
  }

  static visitScope(self: CollectVisitor, scope: Pinned<ReactiveScopeBlock>, state: Pinned<IdBitSet<IdentifierId>>): void {
    "use inline";
    return ReactiveFunctionVisitorVisitScope<CollectVisitor, IdBitSet<IdentifierId>>(
      self,
      scope,
      state,
      reactiveFunctionVisitorVisitBlock_CollectVisitor2,
    );
  }

  static visitPrunedScope(
    collectVisitor: CollectVisitor,
    scope: Pinned<PrunedReactiveScopeBlock>,
    state: Pinned<IdBitSet<IdentifierId>>,
  ): void {
    "use inline";
    return collectVisitor.visitPrunedScope(scope, state);
  }

  static visitTerminal(self: CollectVisitor, stmt: Pinned<ReactiveTerminalStatement>, state: Pinned<IdBitSet<IdentifierId>>): void {
    "use inline";
    return ReactiveFunctionVisitorVisitTerminal<CollectVisitor, IdBitSet<IdentifierId>>(
      self,
      stmt,
      state,
      reactiveFunctionVisitorTraverseTerminal_CollectVisitor2,
    );
  }
}

// From src/react_compiler/reactive_scopes/prune_non_reactive_dependencies.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
