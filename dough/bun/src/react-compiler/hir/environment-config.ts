"use on demand";
"use among threads";
import { Vec } from "../../../rust/vec.ts";
import type { ArrayHashMap } from "../../collections/array-hash-map.ts";
import { OfString2 } from "../../common/manuals.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import type { Effect } from "./index.ts";
import type { TypeConfig, ValueKind } from "./type-config.ts";
import { arrayHashMapDuplicate } from "../index.ts";

/**
 * External function reference (source module + import name).
 * Corresponds to TS `ExternalFunction`.
 */
class ExternalFunctionConfig implements Value {
  constructor(readonly importSpecifierName: string) {}
}

/**
 * Instrumentation configuration.
 * Corresponds to TS `InstrumentationSchema`.
 */
class InstrumentationConfig implements Value {
  constructor(
    readonly fn_: ExternalFunctionConfig,
    readonly globalGating: string | null,
  ) {}
}

/** Custom hook configuration, ported from TS `HookSchema`. */
export class HookConfig implements Value {
  constructor(
    readonly effectKind: Effect,
    readonly valueKind: ValueKind,
    readonly noAlias: boolean,
    readonly transitiveMixedData: boolean,
  ) {}
}

export const enum ExhaustiveEffectDepsMode {
  Off,
  All,
  MissingOnly,
  ExtraOnly,
}

/**
 * Compiler environment configuration. Contains feature flags and settings.
 *
 * Fields that would require passing JS functions across the JS/Rust boundary
 * are omitted with TODO comments. The Rust port uses hardcoded defaults for
 * these (e.g., `defaultModuleTypeProvider`).
 */
export class EnvironmentConfig implements Value {
  constructor(
    /** Custom hook type definitions, keyed by hook name. */
    readonly customHooks: Inline<Pinned<HashMap<string, HookConfig, typeof OfString2>>>,
    /**
     * Pre-resolved module type provider results.
     * Map from module name to TypeConfig, computed by the JS shim.
     */
    readonly moduleTypeProvider: Pinned<ArrayHashMap<string, TypeConfig>> | null,
    /**
     * Custom macro-like function names that should have their operands
     * memoized in the same scope (similar to fbt).
     */
    readonly customMacros: Pinned<Vec<string>> | null,
    readonly enablePreserveExistingMemoizationGuarantees: boolean,
    readonly validatePreserveExistingMemoizationGuarantees: boolean,
    readonly validateExhaustiveMemoizationDependencies: boolean,
    public validateExhaustiveEffectDependencies: ExhaustiveEffectDepsMode,
    readonly enableNameAnonymousFunctions: boolean,
    public validateHooksUsage: boolean,
    readonly validateRefAccessDuringRender: boolean,
    /**
     * For `validateRefAccessDuringRender`: a ref value that meets a value of another kind, at a
     * phi or in an object, stays the ref value that it was. It is then reported where `.current`
     * is read. Upstream forgets where that was, and reports it at each use.
     */
    readonly joinedRefValuesKeepTheirPlace: boolean,
    /**
     * An effect on a variable is reported where it is. Upstream puts the first effect of a kind on a variable for
     * all the later ones, so that each write to a captured variable is reported at the first.
     */
    readonly effectsKeepTheirPlace: boolean,
    /**
     * JSX that is a default, or in one, can be evaluated earlier if its operands can: the parser has made a call of
     * it. Upstream does not compile such a function.
     */
    readonly jsxCanBeReordered: boolean,
    /**
     * What is passed to a method of a mutable array escapes by the array, also for `map`, `filter` and the like, whose
     * signatures say that they keep none of their arguments. To upstream nothing escapes so.
     */
    readonly argumentsOfNoAliasMethodsEscape: boolean,
    /**
     * `({ k: a, b } = o)` where a function captures `a` goes through temporaries, as `[a, b] = o` does. Upstream
     * assigns `b` at once and `a` not, and fails: "Expected consistent kind for destructuring". So do both for `{ a, b }`.
     */
    readonly capturedTargetsWithKeysForceTemporaries: boolean,
    /**
     * Code that is not reached and has a function in it is reported at the first such function. Upstream reports it at
     * its first instruction, which can be the declaration of a later function that the first one refers to.
     */
    readonly unreachableCodeIsReportedAtItsFunction: boolean,
    /**
     * A tag can make something new of the same template each time. So a tagged template is a source of reactivity, and
     * no scope that it is in is kept, unless the signature of the tag says that it is pure. To upstream it is a call.
     */
    readonly taggedTemplatesAreAlwaysCalled: boolean,
    /**
     * `React.useMemo` is React's if `React` is imported from React, under whatever name. To upstream it is if the name
     * is `React`, wherever that comes from.
     */
    readonly reactIsKnownByItsModule: boolean,
    /**
     * For `validate_exhaustive_*_dependencies`: the dependencies that are inferred are in the order of their bytes.
     * Upstream's are in that of `localeCompare`: `a`, `A`, `b`.
     */
    readonly dependenciesAreSortedByBytes: boolean,
    readonly validateNoSetStateInRender: boolean,
    readonly enableUseKeyedState: boolean,
    readonly validateNoSetStateInEffects: boolean,
    public validateNoDerivedComputationsInEffects: boolean,
    readonly validateNoJsxInTryStatements: boolean,
    readonly validateStaticComponents: boolean,
    public validateNoCapitalizedCalls: Pinned<Vec<string>> | null,
    readonly validateBlocklistedImports: Pinned<Vec<string>> | null,
    readonly validateNoImpureFunctionsInRender: boolean,
    readonly enableAssumeHooksFollowRulesOfReact: boolean,
    readonly enableTransitivelyFreezeFunctionExpressions: boolean,
    /** Instrumentation configuration. When set, emits calls to instrument functions. */
    readonly enableEmitInstrumentForget: InstrumentationConfig | null,
    readonly enableFunctionOutlining: boolean,
    readonly enableCustomTypeDefinitionForReanimated: boolean,
    readonly enableTreatRefLikeIdentifiersAsRefs: boolean,
    readonly enableTreatSetIdentifiersAsStateSetters: boolean,
    readonly validateNoVoidUseMemo: boolean,
    readonly enableAllowSetStateFromRefsInEffects: boolean,
    readonly enableVerboseNoSetStateInEffect: boolean,
    readonly enableForest: boolean,
  ) {}

  moved(): EnvironmentConfig {
    return new EnvironmentConfig(
      this.customHooks.moved(),
      this.moduleTypeProvider,
      this.customMacros,
      this.enablePreserveExistingMemoizationGuarantees,
      this.validatePreserveExistingMemoizationGuarantees,
      this.validateExhaustiveMemoizationDependencies,
      this.validateExhaustiveEffectDependencies,
      this.enableNameAnonymousFunctions,
      this.validateHooksUsage,
      this.validateRefAccessDuringRender,
      this.joinedRefValuesKeepTheirPlace,
      this.effectsKeepTheirPlace,
      this.jsxCanBeReordered,
      this.argumentsOfNoAliasMethodsEscape,
      this.capturedTargetsWithKeysForceTemporaries,
      this.unreachableCodeIsReportedAtItsFunction,
      this.taggedTemplatesAreAlwaysCalled,
      this.reactIsKnownByItsModule,
      this.dependenciesAreSortedByBytes,
      this.validateNoSetStateInRender,
      this.enableUseKeyedState,
      this.validateNoSetStateInEffects,
      this.validateNoDerivedComputationsInEffects,
      this.validateNoJsxInTryStatements,
      this.validateStaticComponents,
      this.validateNoCapitalizedCalls,
      this.validateBlocklistedImports,
      this.validateNoImpureFunctionsInRender,
      this.enableAssumeHooksFollowRulesOfReact,
      this.enableTransitivelyFreezeFunctionExpressions,
      this.enableEmitInstrumentForget,
      this.enableFunctionOutlining,
      this.enableCustomTypeDefinitionForReanimated,
      this.enableTreatRefLikeIdentifiersAsRefs,
      this.enableTreatSetIdentifiersAsStateSetters,
      this.validateNoVoidUseMemo,
      this.enableAllowSetStateFromRefsInEffects,
      this.enableVerboseNoSetStateInEffect,
      this.enableForest,
    );
  }

  clone(this: Pinned<EnvironmentConfig>): EnvironmentConfig {
    const moduleTypeProvider = this.moduleTypeProvider;
    const customMacros = this.customMacros;
    const validateNoCapitalizedCalls = this.validateNoCapitalizedCalls;
    const validateBlocklistedImports = this.validateBlocklistedImports;
    return new EnvironmentConfig(
      this.customHooks.clone(),
      moduleTypeProvider !== null ? arrayHashMapDuplicate(moduleTypeProvider) : null,
      customMacros !== null ? customMacros.clone() : null,
      this.enablePreserveExistingMemoizationGuarantees,
      this.validatePreserveExistingMemoizationGuarantees,
      this.validateExhaustiveMemoizationDependencies,
      this.validateExhaustiveEffectDependencies,
      this.enableNameAnonymousFunctions,
      this.validateHooksUsage,
      this.validateRefAccessDuringRender,
      this.joinedRefValuesKeepTheirPlace,
      this.effectsKeepTheirPlace,
      this.jsxCanBeReordered,
      this.argumentsOfNoAliasMethodsEscape,
      this.capturedTargetsWithKeysForceTemporaries,
      this.unreachableCodeIsReportedAtItsFunction,
      this.taggedTemplatesAreAlwaysCalled,
      this.reactIsKnownByItsModule,
      this.dependenciesAreSortedByBytes,
      this.validateNoSetStateInRender,
      this.enableUseKeyedState,
      this.validateNoSetStateInEffects,
      this.validateNoDerivedComputationsInEffects,
      this.validateNoJsxInTryStatements,
      this.validateStaticComponents,
      validateNoCapitalizedCalls !== null ? validateNoCapitalizedCalls.clone() : null,
      validateBlocklistedImports !== null ? validateBlocklistedImports.clone() : null,
      this.validateNoImpureFunctionsInRender,
      this.enableAssumeHooksFollowRulesOfReact,
      this.enableTransitivelyFreezeFunctionExpressions,
      this.enableEmitInstrumentForget,
      this.enableFunctionOutlining,
      this.enableCustomTypeDefinitionForReanimated,
      this.enableTreatRefLikeIdentifiersAsRefs,
      this.enableTreatSetIdentifiersAsStateSetters,
      this.validateNoVoidUseMemo,
      this.enableAllowSetStateFromRefsInEffects,
      this.enableVerboseNoSetStateInEffect,
      this.enableForest,
    );
  }

  static default(): EnvironmentConfig {
    "use inline";
    return new EnvironmentConfig(
      /* customHooks */ HashMap.default2(OfString2),
      /* moduleTypeProvider */ null,
      /* customMacros */ null,
      /* enablePreserveExistingMemoizationGuarantees */ true,
      /* validatePreserveExistingMemoizationGuarantees */ true,
      /* validateExhaustiveMemoizationDependencies */ false,
      /* validateExhaustiveEffectDependencies */ ExhaustiveEffectDepsMode.Off,
      /* enableNameAnonymousFunctions */ false,
      /* validateHooksUsage */ true,
      /* validateRefAccessDuringRender */ true,
      /* joinedRefValuesKeepTheirPlace */ false,
      /* effectsKeepTheirPlace */ false,
      /* jsxCanBeReordered */ true,
      /* argumentsOfNoAliasMethodsEscape */ true,
      /* capturedTargetsWithKeysForceTemporaries */ false,
      /* unreachableCodeIsReportedAtItsFunction */ false,
      /* taggedTemplatesAreAlwaysCalled */ false,
      /* reactIsKnownByItsModule */ true,
      /* dependenciesAreSortedByBytes */ false,
      /* validateNoSetStateInRender */ true,
      /* enableUseKeyedState */ false,
      /* validateNoSetStateInEffects */ false,
      /* validateNoDerivedComputationsInEffects */ false,
      /* validateNoJsxInTryStatements */ false,
      /* validateStaticComponents */ false,
      /* validateNoCapitalizedCalls */ null,
      /* validateBlocklistedImports */ null,
      /* validateNoImpureFunctionsInRender */ false,
      /* enableAssumeHooksFollowRulesOfReact */ true,
      /* enableTransitivelyFreezeFunctionExpressions */ true,
      /* enableEmitInstrumentForget */ null,
      /* enableFunctionOutlining */ true,
      /* enableCustomTypeDefinitionForReanimated */ false,
      /* enableTreatRefLikeIdentifiersAsRefs */ true,
      /* enableTreatSetIdentifiersAsStateSetters */ false,
      /* validateNoVoidUseMemo */ true,
      /* enableAllowSetStateFromRefsInEffects */ true,
      /* enableVerboseNoSetStateInEffect */ false,
      /* enableForest */ false,
    );
  }
}

// From src/react_compiler/hir/environment_config.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
