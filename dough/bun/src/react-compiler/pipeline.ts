"use on demand";
"use among threads";
import { type Bytes, bytesNear } from "../../rust/bytes.ts";
import { caught, failureOf } from "../../rust/core.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { Records } from "../../rust/records.ts";
import { Vec, pinned, reversePart } from "../../rust/vec.ts";
import type { AstRef } from "../ast/index.ts";
import { type ArrayHashMap, arrayHashMapStringUnitAutoContextAstAllocDefault_Default } from "../collections/array-hash-map.ts";
import { OfBytes3, type OfString3 } from "../common/manuals.ts";
import { HashSet, IntoIter, Iter } from "../model/std/collections/hash/set.ts";
import { Codegen, CodegenFunction, type OutlinedFunction, codegenFunction } from "./codegen.ts";
import {
  type CompilerDiagnostic,
  CompilerError,
  CompilerErrorDetail,
  ThrownCompilerDiagnostic,
  ThrownCompilerError,
} from "./diagnostics/index.ts";
import { assertTerminalSuccessorsExist } from "./hir/assert-terminal-blocks-exist.ts";
import { Environment, OutputMode } from "./hir/environment.ts";
import { type EnvironmentConfig, ExhaustiveEffectDepsMode } from "./hir/environment-config.ts";
import type { AliasingEffect, HirFunction, ReactFunctionType, VariableBinding } from "./hir/index.ts";
import type { ReactiveFunction } from "./hir/reactive.ts";
import type { ProgramContext } from "./imports.ts";
import { arrayHashMapEntriesInsert_StringUnit2, arrayHashMapKeys, arrayHashMapReserve, indexSetInsert, newIndexSet } from "./index.ts";
import { alignMethodCallScopes } from "./inference/align-method-call-scopes.ts";
import { alignObjectMethodScopes } from "./inference/align-object-method-scopes.ts";
import { alignReactiveScopesToBlockScopesHir } from "./inference/align-reactive-scopes-to-block-scopes-hir.ts";
import { analyseFunctions } from "./inference/analyse-functions.ts";
import { buildReactiveScopeTerminalsHir } from "./inference/build-reactive-scope-terminals-hir.ts";
import { flattenReactiveLoopsHir } from "./inference/flatten-reactive-loops-hir.ts";
import { flattenScopesWithHooksOrUseHir } from "./inference/flatten-scopes-with-hooks-or-use-hir.ts";
import { inferMutationAliasingEffects } from "./inference/infer-mutation-aliasing-effects.ts";
import { inferMutationAliasingRanges } from "./inference/infer-mutation-aliasing-ranges.ts";
import { inferReactivePlaces } from "./inference/infer-reactive-places.ts";
import { inferReactiveScopeVariables } from "./inference/infer-reactive-scope-variables.ts";
import { memoizeFbtAndMacroOperandsInSameScope } from "./inference/memoize-fbt-and-macro-operands-in-same-scope.ts";
import { mergeOverlappingReactiveScopesHir } from "./inference/merge-overlapping-reactive-scopes-hir.ts";
import { propagateScopeDependenciesHir } from "./inference/propagate-scope-dependencies-hir.ts";
import { buildHirLower } from "./lowering/build-hir/index.ts";
import type { FunctionNode } from "./lowering/hir-builder.ts";
import { constantPropagation } from "./optimization/constant-propagation.ts";
import { deadCodeElimination } from "./optimization/dead-code-elimination.ts";
import { dropManualMemoization } from "./optimization/drop-manual-memoization.ts";
import { inlineImmediatelyInvokedFunctionExpressions } from "./optimization/inline-iifes.ts";
import { mergeConsecutiveBlocks } from "./optimization/merge-consecutive-blocks.ts";
import { optimizeForSsr } from "./optimization/optimize-for-ssr.ts";
import { optimizePropsMethodCalls } from "./optimization/optimize-props-method-calls.ts";
import { outlineFunctions } from "./optimization/outline-functions.ts";
import { pruneMaybeThrows } from "./optimization/prune-maybe-throws.ts";
import { pruneUnusedLabelsHir } from "./optimization/prune-unused-labels-hir.ts";
import type { Host } from "./program.ts";
import { assertScopeInstructionsWithinScopes } from "./reactive-scopes/assert-scope-instructions-within-scopes.ts";
import { assertWellFormedBreakTargets } from "./reactive-scopes/assert-well-formed-break-targets.ts";
import { buildReactiveFunction } from "./reactive-scopes/build-reactive-function.ts";
import { extractScopeDeclarationsFromDestructuring } from "./reactive-scopes/extract-scope-declarations-from-destructuring.ts";
import { mergeReactiveScopesThatInvalidateTogether } from "./reactive-scopes/merge-reactive-scopes-that-invalidate-together.ts";
import { promoteUsedTemporaries } from "./reactive-scopes/promote-used-temporaries.ts";
import { propagateEarlyReturns } from "./reactive-scopes/propagate-early-returns.ts";
import { pruneAlwaysInvalidatingScopes } from "./reactive-scopes/prune-always-invalidating-scopes.ts";
import { pruneHoistedContexts } from "./reactive-scopes/prune-hoisted-contexts.ts";
import { pruneNonEscapingScopes } from "./reactive-scopes/prune-non-escaping-scopes.ts";
import { pruneNonReactiveDependencies } from "./reactive-scopes/prune-non-reactive-dependencies.ts";
import { pruneUnusedLabels } from "./reactive-scopes/prune-unused-labels.ts";
import { pruneUnusedLvalues } from "./reactive-scopes/prune-unused-lvalues.ts";
import { pruneUnusedScopes } from "./reactive-scopes/prune-unused-scopes.ts";
import { renameVariables } from "./reactive-scopes/rename-variables.ts";
import { stabilizeBlockIds } from "./reactive-scopes/stabilize-block-ids.ts";
import { eliminateRedundantPhi } from "./ssa/eliminate-redundant-phi.ts";
import { enterSsa } from "./ssa/enter-ssa.ts";
import { rewriteInstructionKindsBasedOnReassignment } from "./ssa/rewrite-instruction-kinds-based-on-reassignment.ts";
import { inferTypes } from "./typeinference/infer-types.ts";
import { validateContextVariableLvalues } from "./validation/validate-context-variable-lvalues.ts";
import { validateExhaustiveDependencies } from "./validation/validate-exhaustive-dependencies.ts";
import { validateHooksUsage } from "./validation/validate-hooks-usage.ts";
import { validateLocalsNotReassignedAfterRender } from "./validation/validate-locals-not-reassigned-after-render.ts";
import { validateNoCapitalizedCalls } from "./validation/validate-no-capitalized-calls.ts";
import { validateNoDerivedComputationsInEffects } from "./validation/validate-no-derived-computations-in-effects.ts";
import { validateNoFreezingKnownMutableFunctions } from "./validation/validate-no-freezing-known-mutable-functions.ts";
import { validateNoJsxInTryStatement } from "./validation/validate-no-jsx-in-try-statement.ts";
import { validateNoRefAccessInRender } from "./validation/validate-no-ref-access-in-render.ts";
import { validateNoSetStateInEffects } from "./validation/validate-no-set-state-in-effects.ts";
import { validateNoSetStateInRender } from "./validation/validate-no-set-state-in-render.ts";
import { validatePreservedManualMemoization } from "./validation/validate-preserved-manual-memoization.ts";
import { validateStaticComponents } from "./validation/validate-static-components.ts";
import { validateUseMemo } from "./validation/validate-use-memo.ts";

/** Run the compilation pipeline on a single function. */
export function compileFn(
  func: FunctionNode,
  fnName: string | null,
  host: Host,
  fnType: ReactFunctionType,
  envConfig: Pinned<EnvironmentConfig>,
  context: Pinned<ProgramContext>,
  importBindings: Pinned<ArrayHashMap<AstRef, VariableBinding>>,
): CodegenFunction {
  const env = pinned(Environment.withConfig(envConfig.clone()));
  env.fnType = fnType;
  env.outputMode = context.outputMode;
  // ProgramContext owns these `String`s for the whole compile; `StoreStr`
  // borrows their bytes under the same lifetime contract as arena slices.
  const s = context.code;
  env.code = s !== null ? bytesNear(s) : null;
  const contextS = context.filename;
  env.filename = contextS !== null ? bytesNear(contextS) : null;
  const s2 = context.instrumentFnName;
  env.instrumentFnName = s2 !== null ? bytesNear(s2) : null;
  const s3 = context.instrumentGatingName;
  env.instrumentGatingName = s3 !== null ? bytesNear(s3) : null;
  const s4 = context.hookGuardName;
  env.hookGuardName = s4 !== null ? bytesNear(s4) : null;
  const all = arrayHashMapKeys(context.knownReferencedNames);
  const set = pinned(HashSet.default2<Bytes, typeof OfBytes3>(OfBytes3));
  for (const item of all) set.insert(bytesNear(item));
  env.seedUidKnownNames(set);
  const hir = caught((): Pinned<HirFunction> => buildHirLower(func, fnName, host, env, importBindings), ThrownCompilerError);
  env.stackHeld();
  if (hir instanceof ThrownCompilerError) throw hir;
  // Copy renames from lowering to context (keep on env for codegen to apply to type annotations)
  if (env.renames.length !== 0) {
    for (const rename of env.renames.all()) context.renames.push(rename);
  }
  // Upstream `lower()` ends with `if (builder.errors.hasAnyErrors()) return Err(...)`
  // before `builder.build()`, so any error recorded during lowering — Todo
  // (throw-in-try, var, …), Syntax, or Invariant — short-circuits the
  // pipeline. The Bun port records to `env.errors` instead; the equivalent
  // gate lives here so a function known to be rejected does not pay for
  // `runHirPasses`.
  if (env.hasErrors()) throw new ThrownCompilerError(env.takeErrors());
  const [reactiveFn, uniqueIdentifiers]: [Pinned<ReactiveFunction>, Pinned<HashSet<string, typeof OfString3>>] = runHirPasses(
    hir,
    env,
    context,
  );
  const cg = pinned(Codegen.new(host));
  const result2 = caught(
    (): Pinned<CodegenFunction> => codegenFunction(reactiveFn, env, cg, context, uniqueIdentifiers),
    ThrownCompilerError,
  );
  env.stackHeld();
  if (result2 instanceof ThrownCompilerError) throw result2;
  // Check for accumulated errors at the end of the pipeline
  // (matches TS Pipeline.ts: env.hasErrors() → Err at the end)
  if (env.hasErrors()) {
    // Merge UIDs even on error: in TS, Babel's scope.generateUid() permanently
    // registers names in the scope's `uids` map regardless of whether the function
    // compilation succeeds or fails. Without this merge, failed compilations would
    // "leak" _temp names that subsequent successful compilations wouldn't see,
    // causing numbering mismatches vs TS.
    const uidNames = env.takeUidKnownNames();
    if (uidNames !== null) {
      reversePart(uidNames.all.room, 0, uidNames.all.length);
      const iterator: Pinned<IntoIter<Bytes>> = new IntoIter<Bytes>(uidNames.all.moved());
      const s = pinned(newIndexSet<ArrayHashMap<string, true>>(arrayHashMapStringUnitAutoContextAstAllocDefault_Default));
      const lo = 0 as usize;
      arrayHashMapReserve(s, lo);
      while (iterator.reversed.length > 0) {
        const next = iterator.reversed.pop();
        const k = asUtf8(next);
        indexSetInsert(s, k, arrayHashMapEntriesInsert_StringUnit2);
      }
      context.mergeUidKnownNames(s);
    }
    throw new ThrownCompilerError(env.takeErrors());
  }
  // Re-compile outlined functions through the full pipeline.
  // This mirrors TS behavior where outlined functions from JSX outlining
  // are pushed back onto the compilation queue and compiled as components.
  // `fnType` is only `Some` for entries produced by `outline_jsx`, which is
  // fixture-gated; without the feature, every entry passes through unchanged.
  const compiledOutlined = pinned(new Records<OutlinedFunction>());
  for (const item of result2.outlined.all()) compiledOutlined.push(item);
  const uidNames = env.takeUidKnownNames();
  if (uidNames !== null) {
    reversePart(uidNames.all.room, 0, uidNames.all.length);
    const iterator: Pinned<IntoIter<Bytes>> = new IntoIter<Bytes>(uidNames.all.moved());
    const s = pinned(newIndexSet<ArrayHashMap<string, true>>(arrayHashMapStringUnitAutoContextAstAllocDefault_Default));
    const lo = 0 as usize;
    arrayHashMapReserve(s, lo);
    while (iterator.reversed.length > 0) {
      const next = iterator.reversed.pop();
      const k = asUtf8(next);
      indexSetInsert(s, k, arrayHashMapEntriesInsert_StringUnit2);
    }
    context.mergeUidKnownNames(s);
  }
  return new CodegenFunction(
    result2.id,
    result2.params.moved(),
    result2.hasRestArg,
    result2.body.moved(),
    result2.generator,
    result2.isAsync,
    result2.memoSlotsUsed,
    compiledOutlined.moved(),
  );
}

/**
 * Run the compilation pipeline passes on an HIR function (everything after lowering).
 *
 * This is extracted from `compileFn` to allow reuse for outlined functions.
 */
function runHirPasses(
  hir: Pinned<HirFunction>,
  env: Pinned<Environment>,
  context: Pinned<ProgramContext>,
): [Pinned<ReactiveFunction>, Pinned<HashSet<string, typeof OfString3>>] {
  "use inline";
  runAnalysisPasses(hir, env, context, null);
  return runReactiveScopePasses(hir, env, context);
}

/**
 * The passes up to and including the validations of the HIR.
 *
 * With `isFollowed`, what nothing uses is left out, even if it could throw.
 */
export function runAnalysisPasses(
  hir: Pinned<HirFunction>,
  env: Pinned<Environment>,
  context: Pinned<ProgramContext>,
  isFollowed: ((a: Pinned<HirFunction>, b: Pinned<Environment>) => boolean) | null,
): void {
  try {
    const result = failureOf(() => pruneMaybeThrows(hir, env.functions.all()), ThrownCompilerDiagnostic);
    env.stackHeld();
    if (result instanceof ThrownCompilerDiagnostic) throw result;
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    throw new ThrownCompilerError(CompilerError.from(e.error));
  }
  try {
    const result = failureOf(() => validateContextVariableLvalues(hir, env), ThrownCompilerDiagnostic);
    env.stackHeld();
    if (result instanceof ThrownCompilerDiagnostic) throw result;
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    throw new ThrownCompilerError(CompilerError.from(e.error));
  }
  const result = pinned(validateUseMemo(hir, env));
  env.stackHeld();
  if (env.outputMode === OutputMode.Lint) context.logged.merge(result);
  try {
    const result = failureOf(() => dropManualMemoization(hir, env), ThrownCompilerDiagnostic);
    env.stackHeld();
    if (result instanceof ThrownCompilerDiagnostic) throw result;
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    throw new ThrownCompilerError(CompilerError.from(e.error));
  }
  inlineImmediatelyInvokedFunctionExpressions(hir, env);
  env.stackHeld();
  try {
    const result = failureOf(() => mergeConsecutiveBlocks(hir, env.functions.all()), ThrownCompilerDiagnostic);
    env.stackHeld();
    if (result instanceof ThrownCompilerDiagnostic) throw result;
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    throw new ThrownCompilerError(CompilerError.from(e.error));
  }
  try {
    assertTerminalSuccessorsExist(hir);
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    throw new ThrownCompilerError(CompilerError.from(e.error));
  }
  try {
    const result = failureOf(() => enterSsa(hir, env), ThrownCompilerDiagnostic);
    env.stackHeld();
    if (result instanceof ThrownCompilerDiagnostic) throw result;
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    throw new ThrownCompilerError(ssaDiagToError(e.error));
  }
  eliminateRedundantPhi(hir, env);
  env.stackHeld();
  constantPropagation(hir, env);
  env.stackHeld();
  try {
    const result = failureOf(() => inferTypes(hir, env), ThrownCompilerDiagnostic);
    env.stackHeld();
    if (result instanceof ThrownCompilerDiagnostic) throw result;
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    throw new ThrownCompilerError(CompilerError.from(e.error));
  }
  if (env.enableValidations()) {
    if (env.config.validateHooksUsage) {
      try {
        const result = failureOf(() => validateHooksUsage(hir, env), ThrownCompilerDiagnostic);
        env.stackHeld();
        if (result instanceof ThrownCompilerDiagnostic) throw result;
      } catch (e) {
        if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
        throw new ThrownCompilerError(CompilerError.from(e.error));
      }
    }
    if (env.config.validateNoCapitalizedCalls !== null) {
      const result = failureOf(() => validateNoCapitalizedCalls(hir, env), ThrownCompilerError);
      env.stackHeld();
      if (result instanceof ThrownCompilerError) throw result;
    }
  }
  optimizePropsMethodCalls(hir, env);
  env.stackHeld();
  try {
    let result: true | ThrownCompilerDiagnostic;
    try {
      analyseFunctions(hir, env, (innerFunc, innerEnv) => {});
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
      result = e;
    }
    env.stackHeld();
    if (result instanceof ThrownCompilerDiagnostic) throw result;
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    throw new ThrownCompilerError(CompilerError.from(e.error));
  }
  if (env.hasInvariantErrors()) throw new ThrownCompilerError(env.takeInvariantErrors());
  try {
    const result = failureOf(() => inferMutationAliasingEffects(hir, env, false), ThrownCompilerDiagnostic);
    env.stackHeld();
    if (result instanceof ThrownCompilerDiagnostic) throw result;
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    throw new ThrownCompilerError(CompilerError.from(e.error));
  }
  if (env.outputMode === OutputMode.Ssr) {
    optimizeForSsr(hir, env);
    env.stackHeld();
  }
  deadCodeElimination(hir, env);
  env.stackHeld();
  try {
    const result = failureOf(() => pruneMaybeThrows(hir, env.functions.all()), ThrownCompilerDiagnostic);
    env.stackHeld();
    if (result instanceof ThrownCompilerDiagnostic) throw result;
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    throw new ThrownCompilerError(CompilerError.from(e.error));
  }
  try {
    const result = caught((): Pinned<Vec<AliasingEffect>> => inferMutationAliasingRanges(hir, env, false), ThrownCompilerDiagnostic);
    env.stackHeld();
    if (result instanceof ThrownCompilerDiagnostic) throw result;
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    throw new ThrownCompilerError(CompilerError.from(e.error));
  }
  if (env.enableValidations()) {
    validateLocalsNotReassignedAfterRender(hir, env);
    env.stackHeld();
    if (env.config.validateRefAccessDuringRender) {
      validateNoRefAccessInRender(hir, env);
      env.stackHeld();
    }
    if (env.config.validateNoSetStateInRender) {
      try {
        const result = failureOf(() => validateNoSetStateInRender(hir, env), ThrownCompilerDiagnostic);
        env.stackHeld();
        if (result instanceof ThrownCompilerDiagnostic) throw result;
      } catch (e) {
        if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
        throw new ThrownCompilerError(CompilerError.from(e.error));
      }
    }
    if (env.config.validateNoDerivedComputationsInEffects) {
      const result = failureOf(() => validateNoDerivedComputationsInEffects(hir, env), ThrownCompilerError);
      env.stackHeld();
      if (result instanceof ThrownCompilerError) throw result;
    }
    if (env.config.validateNoSetStateInEffects && env.outputMode === OutputMode.Lint) {
      let compilerError: Pinned<CompilerError>;
      try {
        const result = caught((): Pinned<CompilerError> => validateNoSetStateInEffects(hir, env), ThrownCompilerDiagnostic);
        env.stackHeld();
        if (result instanceof ThrownCompilerDiagnostic) throw result;
        compilerError = result;
      } catch (e) {
        if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
        throw new ThrownCompilerError(CompilerError.from(e.error));
      }
      context.logged.merge(compilerError);
    }
    if (env.config.validateNoJsxInTryStatements && env.outputMode === OutputMode.Lint) {
      const validateNoJsx = pinned(validateNoJsxInTryStatement(hir));
      env.stackHeld();
      context.logged.merge(validateNoJsx);
    }
    validateNoFreezingKnownMutableFunctions(hir, env);
    env.stackHeld();
  }
  // Upstream `.unwrap()`s the four validations above, so a recorded error
  // throws here. The Bun ports record into `env.errors` and return `()`;
  // gate explicitly so the reactive-scope passes are not run on a function
  // the end-of-pipeline `hasErrors()` check is going to discard anyway.
  // A linter wants what the later validations say too.
  if (env.outputMode !== OutputMode.Lint && env.hasErrors()) throw new ThrownCompilerError(env.takeErrors());
  // Memoization to validate is followed by the other passes.
  const isReactivityUsed =
    isFollowed === null || env.config.validateExhaustiveEffectDependencies !== ExhaustiveEffectDepsMode.Off || isFollowed(hir, env);
  if (isReactivityUsed) {
    try {
      const result = failureOf(() => inferReactivePlaces(hir, env), ThrownCompilerDiagnostic);
      env.stackHeld();
      if (result instanceof ThrownCompilerDiagnostic) throw result;
    } catch (e) {
      if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
      throw new ThrownCompilerError(CompilerError.from(e.error));
    }
  }
  if (env.enableValidations() && isReactivityUsed) {
    try {
      const result = failureOf(() => validateExhaustiveDependencies(hir, env), ThrownCompilerDiagnostic);
      env.stackHeld();
      if (result instanceof ThrownCompilerDiagnostic) throw result;
    } catch (e) {
      if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
      throw new ThrownCompilerError(CompilerError.from(e.error));
    }
  }
  const result2 = failureOf(() => rewriteInstructionKindsBasedOnReassignment(hir, env), ThrownCompilerError);
  env.stackHeld();
  if (result2 instanceof ThrownCompilerError) throw result2;
  if (env.enableValidations() && env.config.validateStaticComponents && env.outputMode === OutputMode.Lint) {
    const staticComponents = pinned(validateStaticComponents(hir));
    env.stackHeld();
    context.logged.merge(staticComponents);
  }
}

/**
 * The passes from the inference of reactive scopes to the last validation, which is of the
 * `ReactiveFunction`.
 */
export function runReactiveScopePasses(
  hir: Pinned<HirFunction>,
  env: Pinned<Environment>,
  context: Pinned<ProgramContext>,
): [Pinned<ReactiveFunction>, Pinned<HashSet<string, typeof OfString3>>] {
  if (env.enableMemoization()) {
    try {
      const result = failureOf(() => inferReactiveScopeVariables(hir, env), ThrownCompilerDiagnostic);
      env.stackHeld();
      if (result instanceof ThrownCompilerDiagnostic) throw result;
    } catch (e) {
      if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
      throw new ThrownCompilerError(CompilerError.from(e.error));
    }
  }
  const result = memoizeFbtAndMacroOperandsInSameScope(hir, env);
  env.stackHeld();
  if (env.config.enableFunctionOutlining) {
    outlineFunctions(hir, env, result.values);
    env.stackHeld();
  }
  alignMethodCallScopes(hir, env);
  env.stackHeld();
  try {
    const result = failureOf(() => alignObjectMethodScopes(hir, env), ThrownCompilerDiagnostic);
    env.stackHeld();
    if (result instanceof ThrownCompilerDiagnostic) throw result;
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    throw new ThrownCompilerError(CompilerError.from(e.error));
  }
  try {
    const result = failureOf(() => pruneUnusedLabelsHir(hir), ThrownCompilerDiagnostic);
    env.stackHeld();
    if (result instanceof ThrownCompilerDiagnostic) throw result;
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    throw new ThrownCompilerError(CompilerError.from(e.error));
  }
  try {
    assertTerminalSuccessorsExist(hir);
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    throw new ThrownCompilerError(CompilerError.from(e.error));
  }
  try {
    const result = failureOf(() => alignReactiveScopesToBlockScopesHir(hir, env), ThrownCompilerDiagnostic);
    env.stackHeld();
    if (result instanceof ThrownCompilerDiagnostic) throw result;
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    throw new ThrownCompilerError(CompilerError.from(e.error));
  }
  mergeOverlappingReactiveScopesHir(hir, env);
  env.stackHeld();
  try {
    const result = failureOf(() => buildReactiveScopeTerminalsHir(hir, env), ThrownCompilerDiagnostic);
    env.stackHeld();
    if (result instanceof ThrownCompilerDiagnostic) throw result;
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    throw new ThrownCompilerError(CompilerError.from(e.error));
  }
  try {
    assertTerminalSuccessorsExist(hir);
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    throw new ThrownCompilerError(CompilerError.from(e.error));
  }
  flattenReactiveLoopsHir(hir);
  env.stackHeld();
  try {
    const result = failureOf(() => flattenScopesWithHooksOrUseHir(hir, env), ThrownCompilerDiagnostic);
    env.stackHeld();
    if (result instanceof ThrownCompilerDiagnostic) throw result;
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    throw new ThrownCompilerError(CompilerError.from(e.error));
  }
  try {
    assertTerminalSuccessorsExist(hir);
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    throw new ThrownCompilerError(CompilerError.from(e.error));
  }
  try {
    const result = failureOf(() => propagateScopeDependenciesHir(hir, env), ThrownCompilerDiagnostic);
    env.stackHeld();
    if (result instanceof ThrownCompilerDiagnostic) throw result;
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    throw new ThrownCompilerError(CompilerError.from(e.error));
  }
  let reactiveFn: Pinned<ReactiveFunction>;
  try {
    const result = caught((): Pinned<ReactiveFunction> => buildReactiveFunction(hir, env), ThrownCompilerDiagnostic);
    env.stackHeld();
    if (result instanceof ThrownCompilerDiagnostic) throw result;
    reactiveFn = result;
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    throw new ThrownCompilerError(CompilerError.from(e.error));
  }
  try {
    let result: true | ThrownCompilerDiagnostic;
    try {
      assertWellFormedBreakTargets(reactiveFn, env);
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
      result = e;
    }
    env.stackHeld();
    if (result instanceof ThrownCompilerDiagnostic) throw result;
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    throw new ThrownCompilerError(CompilerError.from(e.error));
  }
  let result2: true | ThrownCompilerError;
  try {
    pruneUnusedLabels(reactiveFn, env);
    result2 = true;
  } catch (e) {
    if (!(e instanceof ThrownCompilerError)) throw e;
    result2 = e;
  }
  env.stackHeld();
  if (result2 instanceof ThrownCompilerError) throw result2;
  try {
    let result: true | ThrownCompilerDiagnostic;
    try {
      assertScopeInstructionsWithinScopes(reactiveFn, env);
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
      result = e;
    }
    env.stackHeld();
    if (result instanceof ThrownCompilerDiagnostic) throw result;
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    throw new ThrownCompilerError(CompilerError.from(e.error));
  }
  let result3: true | ThrownCompilerError;
  try {
    pruneNonEscapingScopes(reactiveFn, env);
    result3 = true;
  } catch (e) {
    if (!(e instanceof ThrownCompilerError)) throw e;
    result3 = e;
  }
  env.stackHeld();
  if (result3 instanceof ThrownCompilerError) throw result3;
  let result4: true | ThrownCompilerError;
  try {
    pruneNonReactiveDependencies(reactiveFn, env);
    result4 = true;
  } catch (e) {
    if (!(e instanceof ThrownCompilerError)) throw e;
    result4 = e;
  }
  env.stackHeld();
  if (result4 instanceof ThrownCompilerError) throw result4;
  let result5: true | ThrownCompilerError;
  try {
    pruneUnusedScopes(reactiveFn, env);
    result5 = true;
  } catch (e) {
    if (!(e instanceof ThrownCompilerError)) throw e;
    result5 = e;
  }
  env.stackHeld();
  if (result5 instanceof ThrownCompilerError) throw result5;
  let result6: true | ThrownCompilerError;
  try {
    mergeReactiveScopesThatInvalidateTogether(reactiveFn, env);
    result6 = true;
  } catch (e) {
    if (!(e instanceof ThrownCompilerError)) throw e;
    result6 = e;
  }
  env.stackHeld();
  if (result6 instanceof ThrownCompilerError) throw result6;
  let result7: true | ThrownCompilerError;
  try {
    pruneAlwaysInvalidatingScopes(reactiveFn, env);
    result7 = true;
  } catch (e) {
    if (!(e instanceof ThrownCompilerError)) throw e;
    result7 = e;
  }
  env.stackHeld();
  if (result7 instanceof ThrownCompilerError) throw result7;
  propagateEarlyReturns(reactiveFn, env);
  env.stackHeld();
  pruneUnusedLvalues(reactiveFn, env);
  env.stackHeld();
  try {
    let result2: true | ThrownCompilerDiagnostic;
    try {
      promoteUsedTemporaries(reactiveFn, env, result.inline);
      result2 = true;
    } catch (e) {
      if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
      result2 = e;
    }
    env.stackHeld();
    if (result2 instanceof ThrownCompilerDiagnostic) throw result2;
  } catch (e) {
    if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
    throw new ThrownCompilerError(CompilerError.from(e.error));
  }
  let result8: true | ThrownCompilerError;
  try {
    extractScopeDeclarationsFromDestructuring(reactiveFn, env);
    result8 = true;
  } catch (e) {
    if (!(e instanceof ThrownCompilerError)) throw e;
    result8 = e;
  }
  env.stackHeld();
  if (result8 instanceof ThrownCompilerError) throw result8;
  // Of the passes after it only codegen looks at a label.
  if (env.outputMode !== OutputMode.Lint) {
    stabilizeBlockIds(reactiveFn, env);
    env.stackHeld();
  }
  const variables = pinned(renameVariables(reactiveFn, env));
  env.stackHeld();
  const iterator: Pinned<Iter<string>> = new Iter<string>(variables.all.all(), 0);
  for (let name = iterator.next(); name !== null; name = iterator.next()) context.addNewReference(name);
  let result9: true | ThrownCompilerError;
  try {
    pruneHoistedContexts(reactiveFn, env);
    result9 = true;
  } catch (e) {
    if (!(e instanceof ThrownCompilerError)) throw e;
    result9 = e;
  }
  env.stackHeld();
  if (result9 instanceof ThrownCompilerError) throw result9;
  if (env.config.enablePreserveExistingMemoizationGuarantees || env.config.validatePreserveExistingMemoizationGuarantees) {
    validatePreservedManualMemoization(reactiveFn, env);
    env.stackHeld();
  }
  return [reactiveFn, variables];
}

function ssaDiagToError(diag: Pinned<CompilerDiagnostic>): CompilerError {
  "use cold";
  const loc = diag.primaryLocation();
  const err = pinned(CompilerError.new());
  err.pushErrorDetail(new CompilerErrorDetail(diag.category, diag.reason, diag.description, loc, diag.suggestions));
  return err.moved();
}

// From src/react_compiler/pipeline.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
