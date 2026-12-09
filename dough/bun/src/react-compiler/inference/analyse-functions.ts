"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { failureOf } from "../../../rust/core.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { astAllocVec, astAllocVec2 } from "../../bun-alloc/index.ts";
import { vecFromIter } from "../../model/alloc/ast-alloc.ts";
import { CompilerDiagnostic, ThrownCompilerDiagnostic, ThrownCompilerError, coldInvariant } from "../diagnostics/index.ts";
import type { Environment } from "../hir/environment.ts";
import { IdBitSet, type IdMap, idMapBlockIdBasicBlockAstAllocDefault_Default } from "../hir/id-map.ts";
import {
  type AliasingEffect,
  AliasingEffectKind,
  type BasicBlock,
  type BlockId,
  Effect,
  HIR,
  HirFunction,
  type IdentifierId,
  type Instruction,
  InstructionValueKind,
  type ParamPattern,
  Place,
  ReactFunctionType,
} from "../hir/index.ts";
import { newIndexMap } from "../index.ts";
import { inferMutationAliasingEffects } from "./infer-mutation-aliasing-effects.ts";
import { inferMutationAliasingRanges } from "./infer-mutation-aliasing-ranges.ts";
import { inferReactiveScopeVariables } from "./infer-reactive-scope-variables.ts";
import { nestedTooDeeply } from "../lowering/index.ts";
import { deadCodeElimination } from "../optimization/dead-code-elimination.ts";
import { rewriteInstructionKindsBasedOnReassignment } from "../ssa/rewrite-instruction-kinds-based-on-reassignment.ts";

/**
 * Analyse all nested function expressions and object methods in `func`.
 *
 * For each inner function found, runs `lowerWithMutationAliasing` to infer
 * its aliasing effects, then resets context variable mutable ranges.
 *
 * The optional `debugLogger` callback is invoked after processing each inner
 * function, receiving `(&HirFunction, &Environment)` so the caller can produce
 * debug output. This mirrors the TS `fn.env.logger?.debugLogIRs` call inside
 * `lowerWithMutationAliasing`.
 *
 * Corresponds to TS `analyseFunctions(func: HIRFunction): void`.
 */
export function analyseFunctions(
  func: Pinned<HirFunction>,
  env: Pinned<Environment>,
  debugLogger: (a: Pinned<HirFunction>, b: Pinned<Environment>) => void,
): void {
  if (!env.hasStack()) throw new ThrownCompilerDiagnostic(nestedTooDeeply());
  // Collect FunctionIds from FunctionExpression/ObjectMethod instructions.
  // We collect first to avoid borrow conflicts with env.functions.
  const innerFuncIds = pinned(new Vec<u32>());
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      const x = instr.value;
      if (x.kind === InstructionValueKind.FunctionExpression || x.kind === InstructionValueKind.ObjectMethod) {
        innerFuncIds.push(x.loweredFunc.func);
      }
    }
  }
  // Process each inner function
  for (const funcId of innerFuncIds.all()) {
    // Take the inner function out of the arena to avoid borrow conflicts
    const innerFunc = env.functions.room[funcId];
    env.functions.room[funcId] = placeholderFunction();
    lowerWithMutationAliasing(innerFunc, env, debugLogger);
    // If an invariant error was recorded, put the function back and stop processing
    if (env.hasInvariantErrors()) {
      env.functions.room[funcId] = innerFunc;
      return;
    }
    // Reset mutable range for outer inferMutationAliasingEffects.
    //
    // NOTE: inferReactiveScopeVariables makes identifiers in the scope
    // point to the *same* mutableRange instance (in TS). In Rust, scopes
    // are stored in an arena, so we reset both the identifier's range
    // and clear its scope.
    for (const item of innerFunc.context.all()) {
      const newRange = pinned(env.newMutableRange(0, 0));
      const at = item.identifier;
      const ident = env.identifiers.room[at];
      ident.mutableRange.become(newRange);
      ident.scope = null;
    }
    // Put the function back
    env.functions.room[funcId] = innerFunc;
  }
}

/**
 * Run mutation/aliasing inference on an inner function.
 *
 * Corresponds to TS `lowerWithMutationAliasing(fn: HIRFunction): void`.
 */
function lowerWithMutationAliasing(
  func: Pinned<HirFunction>,
  env: Pinned<Environment>,
  debugLogger: (a: Pinned<HirFunction>, b: Pinned<Environment>) => void,
): void {
  // Phase 1: Recursively analyse nested functions first (depth-first)
  analyseFunctions(func, env, debugLogger);
  // inferMutationAliasingEffects on the inner function
  inferMutationAliasingEffects(func, env, true);
  // Check for invariant errors (e.g., uninitialized value kind)
  // In TS, these throw from within inferMutationAliasingEffects, aborting
  // the rest of the function processing.
  if (env.hasInvariantErrors()) return;
  // deadCodeElimination for inner functions
  deadCodeElimination(func, env);
  // inferMutationAliasingRanges — returns the externally-visible function effects
  const functionEffects = pinned(inferMutationAliasingRanges(func, env, true));
  // rewriteInstructionKindsBasedOnReassignment
  const result = failureOf(() => rewriteInstructionKindsBasedOnReassignment(func, env), ThrownCompilerError);
  if (result instanceof ThrownCompilerError) {
    const err = result.error;
    env.errors.merge(err);
    return;
  }
  // inferReactiveScopeVariables on the inner function
  inferReactiveScopeVariables(func, env);
  // Phase 2: Populate the Effect of each context variable to use in inferring
  // the outer function. Corresponds to TS Phase 2 in lowerWithMutationAliasing.
  const capturedOrMutated = pinned(IdBitSet.new<IdentifierId>());
  for (const effect of functionEffects.all()) {
    switch (effect.kind) {
      case AliasingEffectKind.Assign:
        capturedOrMutated.insert(effect.from.identifier);
        break;
      case AliasingEffectKind.Alias:
        capturedOrMutated.insert(effect.from.identifier);
        break;
      case AliasingEffectKind.Capture:
        capturedOrMutated.insert(effect.from.identifier);
        break;
      case AliasingEffectKind.CreateFrom:
        capturedOrMutated.insert(effect.from.identifier);
        break;
      case AliasingEffectKind.MaybeAlias:
        capturedOrMutated.insert(effect.from.identifier);
        break;
      case AliasingEffectKind.Mutate:
        capturedOrMutated.insert(effect.value.identifier);
        break;
      case AliasingEffectKind.MutateConditionally:
        capturedOrMutated.insert(effect.value.identifier);
        break;
      case AliasingEffectKind.MutateTransitive:
        capturedOrMutated.insert(effect.value.identifier);
        break;
      case AliasingEffectKind.MutateTransitiveConditionally:
        capturedOrMutated.insert(effect.value.identifier);
        break;
      case AliasingEffectKind.Impure:
      case AliasingEffectKind.Render:
      case AliasingEffectKind.MutateFrozen:
      case AliasingEffectKind.MutateGlobal:
      case AliasingEffectKind.CreateFunction:
      case AliasingEffectKind.Create:
      case AliasingEffectKind.Freeze:
      case AliasingEffectKind.ImmutableCapture:
        break;
      case AliasingEffectKind.Apply:
        // no-op
        throw new ThrownCompilerDiagnostic(
          CompilerDiagnostic.from(
            coldInvariant("[AnalyzeFunctions] Expected Apply effects to be replaced with more precise effects", null, null),
          ),
        );
    }
  }
  func.aliasingEffects = vecFromIter<AliasingEffect, Pinned<Vec<AliasingEffect>>>(functionEffects);
  for (const item of func.context.all()) {
    if (capturedOrMutated.contains(item.identifier) || item.effect === Effect.Capture) item.effect = Effect.Capture;
    else item.effect = Effect.Read;
  }
  // Log the inner function's state (mirrors TS: fn.env.logger?.debugLogIRs)
  debugLogger(func, env);
}

/**
 * Create a placeholder HirFunction for temporarily swapping an inner function
 * out of `env.functions` via `std::mem::replace`. The placeholder is never
 * read — the real function is swapped back immediately after processing.
 */
function placeholderFunction(): HirFunction {
  "use inline";
  return new HirFunction(
    /* loc */ null,
    /* id */ null,
    /* nameHint */ null,
    /* fnType */ ReactFunctionType.Other,
    /* params */ astAllocVec<ParamPattern>(),
    /* returns */ new Place(/* identifier */ 0, Effect.Unknown, /* reactive */ false, /* loc */ null),
    /* context */ astAllocVec2<Pinned<Place>>(),
    /* body */ new HIR(0, newIndexMap<IdMap<BlockId, Pinned<BasicBlock>>>(idMapBlockIdBasicBlockAstAllocDefault_Default)),
    astAllocVec<Pinned<Instruction>>(),
    /* generator */ false,
    /* isAsync */ false,
    /* directives */ astAllocVec<Bytes>(),
    /* aliasingEffects */ null,
  );
}

// From src/react_compiler/inference/analyse_functions.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
