"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { Vec } from "../../../rust/vec.ts";
import type { OfBytes2 } from "../../common/manuals.ts";
import type { Expr } from "../ast/expr.ts";
import type { Name, OfNameName } from "../ast/name.ts";
import "./n/data.ts";
import "./prettier.ts";
import { AxiosNoUnboundedRequests } from "./rules/bun-axios-no-unbounded-requests.ts";
import { ConsistentDirectivePrefix } from "./rules/bun-consistent-directive-prefix.ts";
import { FastCheckNoUnseededRandom } from "./rules/bun-fast-check-no-unseeded-random.ts";
import { JsxNoForbiddenNesting } from "./rules/bun-jsx-no-forbidden-nesting.ts";
import { NoArrayJustToCount } from "./rules/bun-no-array-just-to-count.ts";
import { NoCastToBrand } from "./rules/bun-no-cast-to-brand.ts";
import { NoConsoleWindowFlash } from "./rules/bun-no-console-window-flash.ts";
import { NoCwdDependentPath } from "./rules/bun-no-cwd-dependent-path.ts";
import { NoEagerDynamicImport } from "./rules/bun-no-eager-dynamic-import.ts";
import { NoEagerNativeAddon } from "./rules/bun-no-eager-native-addon.ts";
import { NoEnvAtModuleScope, type State as BunNoEnvAtModuleScopeState } from "./rules/bun-no-env-at-module-scope.ts";
import { NoLiteralTempDir } from "./rules/bun-no-literal-temp-dir.ts";
import { NoNegativeRepeatCount } from "./rules/bun-no-negative-repeat-count.ts";
import { NoRedundantCatchType } from "./rules/bun-no-redundant-catch-type.ts";
import { NoRestrictedText } from "./rules/bun-no-restricted-text.ts";
import { NoSideEffectsOnImport } from "./rules/bun-no-side-effects-on-import.ts";
import { NoUnhandledEmitterErrors } from "./rules/bun-no-unhandled-emitter-errors.ts";
import { NoUnportableCommands } from "./rules/bun-no-unportable-commands.ts";
import { NoUselessSpreadFallback } from "./rules/bun-no-useless-spread-fallback.ts";
import { PreferBuiltinSleep } from "./rules/bun-prefer-builtin-sleep.ts";
import { PreferLocalModule } from "./rules/bun-prefer-local-module.ts";
import { PreferTimeoutSignal } from "./rules/bun-prefer-timeout-signal.ts";
import { PreferUrlForSiblingFiles } from "./rules/bun-prefer-url-for-sibling-files.ts";
import { ReactNoLatestValueRef } from "./rules/bun-react-no-latest-value-ref.ts";
import { ReactNoLocalRenderHelpers } from "./rules/bun-react-no-local-render-helpers.ts";
import { ReactNoNamespaceHooks } from "./rules/bun-react-no-namespace-hooks.ts";
import { ReactPreferUpdaterFunction } from "./rules/bun-react-prefer-updater-function.ts";
import { ZodPreferLazySchema } from "./rules/bun-zod-prefer-lazy-schema.ts";
import { ConsistentTypeSpecifierStyle } from "./rules/import-consistent-type-specifier-style.ts";
import { Default } from "./rules/import-default.ts";
import { DynamicImportChunkname } from "./rules/import-dynamic-import-chunkname.ts";
import { EnforceNodeProtocolUsage } from "./rules/import-enforce-node-protocol-usage.ts";
import { Export } from "./rules/import-export.ts";
import { ExportsLast } from "./rules/import-exports-last.ts";
import { Extensions } from "./rules/import-extensions.ts";
import { First } from "./rules/import-first.ts";
import { GroupExports, type State as RulesImportGroupExportsState } from "./rules/import-group-exports.ts";
import { MaxDependencies } from "./rules/import-max-dependencies.ts";
import { Named, type State as RulesImportNamedState } from "./rules/import-named.ts";
import { Namespace, type State as RulesImportNamespaceState } from "./rules/import-namespace.ts";
import { NewlineAfterImport, type State as RulesImportNewlineAfterImportState } from "./rules/import-newline-after-import.ts";
import { NoAbsolutePath } from "./rules/import-no-absolute-path.ts";
import { NoAmd } from "./rules/import-no-amd.ts";
import { NoAnonymousDefaultExport } from "./rules/import-no-anonymous-default-export.ts";
import { NoCommonjs, type State as RulesImportNoCommonjsState } from "./rules/import-no-commonjs.ts";
import { NoCycle } from "./rules/import-no-cycle.ts";
import { NoDefaultExport } from "./rules/import-no-default-export.ts";
import { NoDeprecated, type State as RulesImportNoDeprecatedState } from "./rules/import-no-deprecated.ts";
import { NoDuplicates } from "./rules/import-no-duplicates.ts";
import { NoDynamicRequire } from "./rules/import-no-dynamic-require.ts";
import { NoEmptyNamedBlocks } from "./rules/import-no-empty-named-blocks.ts";
import { NoExtraneousDependencies } from "./rules/import-no-extraneous-dependencies.ts";
import { NoImportModuleExports } from "./rules/import-no-import-module-exports.ts";
import { NoInternalModules } from "./rules/import-no-internal-modules.ts";
import { NoMutableExports } from "./rules/import-no-mutable-exports.ts";
import { NoNamedAsDefault, type State as RulesImportNoNamedAsDefaultState } from "./rules/import-no-named-as-default.ts";
import { NoNamedAsDefaultMember, type State as RulesImportNoNamedAsDefaultMemberState } from "./rules/import-no-named-as-default-member.ts";
import { NoNamedDefault } from "./rules/import-no-named-default.ts";
import { NoNamedExport } from "./rules/import-no-named-export.ts";
import { NoNamespace } from "./rules/import-no-namespace.ts";
import { NoNodejsModules, type State as RulesImportNoNodejsModulesState } from "./rules/import-no-nodejs-modules.ts";
import { NoRelativePackages } from "./rules/import-no-relative-packages.ts";
import { NoRelativeParentImports } from "./rules/import-no-relative-parent-imports.ts";
import { NoRestrictedPaths } from "./rules/import-no-restricted-paths.ts";
import { NoSelfImport } from "./rules/import-no-self-import.ts";
import { NoUnassignedImport } from "./rules/import-no-unassigned-import.ts";
import { NoUnresolved } from "./rules/import-no-unresolved.ts";
import { NoUnusedModules } from "./rules/import-no-unused-modules.ts";
import { NoUselessPathSegments } from "./rules/import-no-useless-path-segments.ts";
import { NoWebpackLoaderSyntax } from "./rules/import-no-webpack-loader-syntax.ts";
import { Order } from "./rules/import-order.ts";
import { type ExportSummary, PreferDefaultExport } from "./rules/import-prefer-default-export.ts";
import { Unambiguous } from "./rules/import-unambiguous.ts";
import { NoProcessExit } from "./rules/n-no-process-exit.ts";
import { EsSyntax, type State as RulesNNoUnsupportedFeaturesEsSyntaxState } from "./rules/n-no-unsupported-features-es-syntax.ts";
import { CallbackReturn, type State as RulesNodeCallbackReturnState } from "./rules/node-callback-return.ts";
import { ExportsStyle } from "./rules/node-exports-style.ts";
import { GlobalRequire } from "./rules/node-global-require.ts";
import { HandleCallbackErr } from "./rules/node-handle-callback-err.ts";
import { NoExportsAssign } from "./rules/node-no-exports-assign.ts";
import { NoMixedRequires } from "./rules/node-no-mixed-requires.ts";
import { NoNewRequire } from "./rules/node-no-new-require.ts";
import { NoPathConcat } from "./rules/node-no-path-concat.ts";
import { NoProcessEnv } from "./rules/node-no-process-env.ts";
import { NoSync } from "./rules/node-no-sync.ts";
import { NoTopLevelAwait } from "./rules/node-no-top-level-await.ts";
import { ApproxConstant } from "./rules/oxc-approx-constant.ts";
import { BadArrayMethodOnArguments } from "./rules/oxc-bad-array-method-on-arguments.ts";
import { BadBitwiseOperator } from "./rules/oxc-bad-bitwise-operator.ts";
import { BadCharAtComparison } from "./rules/oxc-bad-char-at-comparison.ts";
import { BadComparisonSequence } from "./rules/oxc-bad-comparison-sequence.ts";
import { BadAllArg } from "./rules/oxc-bad-match-all-arg.ts";
import { BadMinMaxFunc } from "./rules/oxc-bad-min-max-func.ts";
import { BadObjectLiteralComparison } from "./rules/oxc-bad-object-literal-comparison.ts";
import { BranchesSharingCode } from "./rules/oxc-branches-sharing-code.ts";
import { ConstComparisons } from "./rules/oxc-const-comparisons.ts";
import { DoubleComparisons } from "./rules/oxc-double-comparisons.ts";
import { ErasingOp } from "./rules/oxc-erasing-op.ts";
import { MisrefactoredAssignOp } from "./rules/oxc-misrefactored-assign-op.ts";
import { MissingThrow } from "./rules/oxc-missing-throw.ts";
import { NoAccumulatingSpread, type State as RulesOxcNoAccumulatingSpreadState } from "./rules/oxc-no-accumulating-spread.ts";
import { NoAsyncAwait } from "./rules/oxc-no-async-await.ts";
import { NoAsyncEndpointHandlers } from "./rules/oxc-no-async-endpoint-handlers.ts";
import { NoBarrelFile } from "./rules/oxc-no-barrel-file.ts";
import { NoConstEnum } from "./rules/oxc-no-const-enum.ts";
import { NoMapSpread, type State as RulesOxcNoMapSpreadState } from "./rules/oxc-no-map-spread.ts";
import { NoOptionalChaining } from "./rules/oxc-no-optional-chaining.ts";
import { NoRestSpreadProperties } from "./rules/oxc-no-rest-spread-properties.ts";
import { NoThisInExportedFunction, type State as RulesOxcNoThisInExportedFunctionState } from "./rules/oxc-no-this-in-exported-function.ts";
import { NumberArgOutOfRange } from "./rules/oxc-number-arg-out-of-range.ts";
import { OnlyUsedInRecursion, type State as RulesOxcOnlyUsedInRecursionState } from "./rules/oxc-only-used-in-recursion.ts";
import { UninvokedArrayCallback } from "./rules/oxc-uninvoked-array-callback.ts";
import { AlwaysReturn } from "./rules/promise-always-return.ts";
import { AvoidNew } from "./rules/promise-avoid-new.ts";
import { CatchOrReturn } from "./rules/promise-catch-or-return.ts";
import { NoCallbackInPromise } from "./rules/promise-no-callback-in-promise.ts";
import { NoMultipleResolved } from "./rules/promise-no-multiple-resolved.ts";
import { NoNesting, type State as RulesPromiseNoNestingState } from "./rules/promise-no-nesting.ts";
import { NoNewStatics } from "./rules/promise-no-new-statics.ts";
import { NoPromiseInCallback } from "./rules/promise-no-promise-in-callback.ts";
import { NoReturnInFinally } from "./rules/promise-no-return-in-finally.ts";
import { NoReturnWrap, type State as RulesPromiseNoReturnWrapState } from "./rules/promise-no-return-wrap.ts";
import { ParamNames } from "./rules/promise-param-names.ts";
import { PreferAwaitToCallbacks } from "./rules/promise-prefer-await-to-callbacks.ts";
import { PreferAwaitToThen } from "./rules/promise-prefer-await-to-then.ts";
import { PreferCatch } from "./rules/promise-prefer-catch.ts";
import { SpecOnly } from "./rules/promise-spec-only.ts";
import { ValidParams } from "./rules/promise-valid-params.ts";
import { ExhaustiveDeps, type State as RulesReactHooksExhaustiveDepsState } from "./rules/react-hooks-exhaustive-deps.ts";
import { RulesOfHooks, type State as RulesReactHooksRulesOfHooksState } from "./rules/react-hooks-rules-of-hooks.ts";
import { BanTypes } from "./rules/typescript-ban-types.ts";
import type { RuleEntry } from "../runner.ts";
import { RuleMadeBy, RuleOf, RuleOfNullable, RuleOfOptional } from "../../model/lint/runner.ts";
import type { AncestorMemo } from "../utils/ancestor-memo.ts";
import type { HashMap } from "../../model/std/collections/hash/map.ts";
import "./n/index-tables.ts";
import "../../md/html-renderer.ts";
import "../../model/sql-jsc/jsc.ts";
import "../../runtime/cli/pack-command.ts";
import { UnsupportedBuiltins } from "./rules/n-no-unsupported-features-es-builtins.ts";
import { Format } from "./rules/prettier-bun-format.ts";

/** Sorted by name. */
export const RULES: Lasting<RuleEntry[]> = [
  new RuleOf(AxiosNoUnboundedRequests),
  new RuleOf(ConsistentDirectivePrefix),
  new RuleOf<typeof FastCheckNoUnseededRandom, Pinned<AncestorMemo<true>>>(FastCheckNoUnseededRandom),
  new RuleOf<typeof JsxNoForbiddenNesting, Pinned<Vec<u32>>>(JsxNoForbiddenNesting),
  new RuleOf(NoArrayJustToCount),
  new RuleOf(NoCastToBrand),
  new RuleOf(NoConsoleWindowFlash),
  new RuleOf(NoCwdDependentPath),
  new RuleOf<typeof NoEagerDynamicImport, Pinned<AncestorMemo<true>>>(NoEagerDynamicImport),
  new RuleOf<typeof NoEagerNativeAddon, Pinned<AncestorMemo<true>>>(NoEagerNativeAddon),
  new RuleOf<typeof NoEnvAtModuleScope, BunNoEnvAtModuleScopeState>(NoEnvAtModuleScope),
  new RuleOf(NoLiteralTempDir),
  new RuleOf(NoNegativeRepeatCount),
  new RuleOf(NoRedundantCatchType),
  new RuleOf(NoRestrictedText, NoRestrictedText.validate),
  new RuleOf(NoSideEffectsOnImport),
  new RuleOf(NoUnhandledEmitterErrors),
  new RuleOf(NoUnportableCommands),
  new RuleOf(NoUselessSpreadFallback),
  new RuleOf(PreferBuiltinSleep),
  new RuleOf(PreferLocalModule),
  new RuleOf(PreferTimeoutSignal),
  new RuleOf(PreferUrlForSiblingFiles),
  new RuleOf(ReactNoLatestValueRef),
  new RuleOf<typeof ReactNoLocalRenderHelpers, Pinned<AncestorMemo<Expr>>>(ReactNoLocalRenderHelpers, ReactNoLocalRenderHelpers.validate),
  new RuleOf(ReactNoNamespaceHooks),
  new RuleOf(ReactPreferUpdaterFunction),
  new RuleOf<typeof ZodPreferLazySchema, [u32, Pinned<AncestorMemo<true>>], Pinned<ZodPreferLazySchema>>(ZodPreferLazySchema),
  new RuleOf(ConsistentTypeSpecifierStyle),
  new RuleOf(Default),
  new RuleOf(DynamicImportChunkname, DynamicImportChunkname.validate),
  new RuleOfNullable<typeof EnforceNodeProtocolUsage, [u32, u32, u32] | null>(EnforceNodeProtocolUsage),
  new RuleOf(Export),
  new RuleOf(ExportsLast),
  new RuleOf<typeof Extensions, Pinned<HashMap<Name, Pinned<Buf> | null, typeof OfNameName>>>(Extensions),
  new RuleMadeBy(First.META(false), First.ON, it => First.new<false>(it)),
  new RuleOf<typeof GroupExports, Pinned<RulesImportGroupExportsState>>(GroupExports),
  new RuleMadeBy(First.META(true), First.ON, it => First.new<true>(it)),
  new RuleOf(MaxDependencies),
  new RuleOf<typeof Named, Pinned<RulesImportNamedState>>(Named),
  new RuleOf<typeof Namespace, Pinned<RulesImportNamespaceState>>(Namespace),
  new RuleOf<typeof NewlineAfterImport, Pinned<RulesImportNewlineAfterImportState>>(NewlineAfterImport),
  new RuleOf(NoAbsolutePath),
  new RuleOf<typeof NoAmd, Pinned<AncestorMemo<true>>>(NoAmd),
  new RuleOf(NoAnonymousDefaultExport),
  new RuleOf<typeof NoCommonjs, RulesImportNoCommonjsState>(NoCommonjs),
  new RuleOf<typeof NoCycle, true, Pinned<NoCycle>>(NoCycle),
  new RuleOf(NoDefaultExport),
  new RuleOf<typeof NoDeprecated, Pinned<RulesImportNoDeprecatedState>>(NoDeprecated),
  new RuleOf(NoDuplicates),
  new RuleOf(NoDynamicRequire),
  new RuleOfOptional<typeof NoEmptyNamedBlocks, [u32, string] | null | undefined>(NoEmptyNamedBlocks),
  new RuleOf<typeof NoExtraneousDependencies, true, Pinned<NoExtraneousDependencies>>(NoExtraneousDependencies),
  new RuleOf<typeof NoImportModuleExports, Lasting<[Name, u32][]>>(NoImportModuleExports),
  new RuleOf(NoInternalModules),
  new RuleOf(NoMutableExports),
  new RuleOf<typeof NoNamedAsDefault, RulesImportNoNamedAsDefaultState>(NoNamedAsDefault),
  new RuleOf<typeof NoNamedAsDefaultMember, RulesImportNoNamedAsDefaultMemberState>(NoNamedAsDefaultMember),
  new RuleOf(NoNamedDefault),
  new RuleOf(NoNamedExport),
  new RuleOf(NoNamespace),
  new RuleOf<typeof NoNodejsModules, RulesImportNoNodejsModulesState>(NoNodejsModules),
  new RuleOf(NoRelativePackages),
  new RuleOf(NoRelativeParentImports),
  new RuleOf<typeof NoRestrictedPaths, Pinned<Vec<u32>>, Pinned<NoRestrictedPaths>>(NoRestrictedPaths),
  new RuleOf(NoSelfImport),
  new RuleOf(NoUnassignedImport),
  new RuleOf(NoUnresolved),
  new RuleOfOptional<typeof NoUnusedModules, Pinned<HashMap<Bytes, boolean, typeof OfBytes2>> | null | undefined, Pinned<NoUnusedModules>>(
    NoUnusedModules,
  ),
  new RuleOf(NoUselessPathSegments),
  new RuleOf(NoWebpackLoaderSyntax),
  new RuleOf<typeof Order, true, Pinned<Order>>(Order),
  new RuleOf<typeof PreferDefaultExport, ExportSummary>(PreferDefaultExport),
  new RuleOf(Unambiguous),
  new RuleOf(NoProcessExit),
  new RuleMadeBy(UnsupportedBuiltins.META(false), UnsupportedBuiltins.ON, it => UnsupportedBuiltins.new(it, false)),
  new RuleOf<typeof EsSyntax, Pinned<RulesNNoUnsupportedFeaturesEsSyntaxState>, Pinned<EsSyntax>>(EsSyntax),
  new RuleMadeBy(UnsupportedBuiltins.META(true), UnsupportedBuiltins.ON, it => UnsupportedBuiltins.new(it, true)),
  new RuleOf<typeof CallbackReturn, Pinned<RulesNodeCallbackReturnState>, Pinned<CallbackReturn>>(CallbackReturn),
  new RuleOf<typeof ExportsStyle, Pinned<AncestorMemo<boolean>>>(ExportsStyle),
  new RuleOf<typeof GlobalRequire, Pinned<AncestorMemo<true>>>(GlobalRequire),
  new RuleOf(HandleCallbackErr),
  new RuleOf<typeof NoExportsAssign, Pinned<AncestorMemo<boolean>>>(NoExportsAssign),
  new RuleOf(NoMixedRequires),
  new RuleOf(NoNewRequire),
  new RuleOf(NoPathConcat),
  new RuleOf(NoProcessEnv),
  new RuleOf<typeof NoSync, Pinned<AncestorMemo<true>>>(NoSync),
  new RuleOf<typeof NoTopLevelAwait, Pinned<AncestorMemo<true>>>(NoTopLevelAwait),
  new RuleOf(ApproxConstant),
  new RuleOf(BadArrayMethodOnArguments),
  new RuleOf(BadBitwiseOperator),
  new RuleOf(BadCharAtComparison),
  new RuleOf<typeof BadComparisonSequence, Pinned<AncestorMemo<boolean>>>(BadComparisonSequence),
  new RuleMadeBy(BadAllArg.META(false), BadAllArg.ON(false), it => BadAllArg.new(it, false)),
  new RuleOf(BadMinMaxFunc),
  new RuleOf(BadObjectLiteralComparison),
  new RuleMadeBy(BadAllArg.META(true), BadAllArg.ON(true), it => BadAllArg.new(it, true)),
  new RuleOf(BranchesSharingCode),
  new RuleOf<typeof ConstComparisons, Pinned<Vec<Expr>>>(ConstComparisons),
  new RuleOf(DoubleComparisons),
  new RuleOf(ErasingOp),
  new RuleOf(MisrefactoredAssignOp),
  new RuleOf(MissingThrow),
  new RuleOf<typeof NoAccumulatingSpread, Pinned<RulesOxcNoAccumulatingSpreadState>>(NoAccumulatingSpread),
  new RuleOf(NoAsyncAwait),
  new RuleOf(NoAsyncEndpointHandlers),
  new RuleOf(NoBarrelFile),
  new RuleOf(NoConstEnum),
  new RuleOf<typeof NoMapSpread, RulesOxcNoMapSpreadState>(NoMapSpread),
  new RuleOf(NoOptionalChaining),
  new RuleOf(NoRestSpreadProperties),
  new RuleOf<typeof NoThisInExportedFunction, Pinned<RulesOxcNoThisInExportedFunctionState>>(NoThisInExportedFunction),
  new RuleOf(NumberArgOutOfRange),
  new RuleOf<typeof OnlyUsedInRecursion, RulesOxcOnlyUsedInRecursionState>(OnlyUsedInRecursion),
  new RuleOf(UninvokedArrayCallback),
  new RuleMadeBy(Format.META(false), Format.ON, it => Format.new(it, false)),
  new RuleMadeBy(Format.META(true), Format.ON, it => Format.new(it, true)),
  new RuleOf(AlwaysReturn),
  new RuleOf(AvoidNew),
  new RuleOf(CatchOrReturn),
  new RuleOf<typeof NoCallbackInPromise, Pinned<AncestorMemo<boolean>>>(NoCallbackInPromise),
  new RuleOf(NoMultipleResolved),
  new RuleOf<typeof NoNesting, Pinned<RulesPromiseNoNestingState>>(NoNesting),
  new RuleOf(NoNewStatics),
  new RuleOf<typeof NoPromiseInCallback, Pinned<AncestorMemo<true>>>(NoPromiseInCallback),
  new RuleOf(NoReturnInFinally),
  new RuleOf<typeof NoReturnWrap, RulesPromiseNoReturnWrapState>(NoReturnWrap),
  new RuleOf(ParamNames),
  new RuleOf<typeof PreferAwaitToCallbacks, Pinned<AncestorMemo<true>>>(PreferAwaitToCallbacks),
  new RuleOf<typeof PreferAwaitToThen, Pinned<AncestorMemo<true>>>(PreferAwaitToThen),
  new RuleOf(PreferCatch),
  new RuleOf<typeof SpecOnly, Name>(SpecOnly),
  new RuleOf(ValidParams),
  new RuleOf<typeof ExhaustiveDeps, Pinned<RulesReactHooksExhaustiveDepsState>>(ExhaustiveDeps),
  new RuleOf<typeof RulesOfHooks, Pinned<RulesReactHooksRulesOfHooksState>>(RulesOfHooks),
  new RuleOf(BanTypes),
];

// From src/lint/plugins/lib.rs:
// Rules from plugins that many projects use with ESLint and oxlint. Each is a port of the rule with the same name, and
// has the same options, messages and report locations:
// - `react-hooks`: https://github.com/facebook/react/tree/main/packages/eslint-plugin-react-hooks (Copyright Meta Platforms,
//   Inc. and affiliates, MIT License)
// - `import`: https://github.com/import-js/eslint-plugin-import (Copyright Ben Mosher, MIT License)
// - `n`: https://github.com/eslint-community/eslint-plugin-n (Copyright Toru Nagashima, MIT License)
// - `oxc`: https://github.com/oxc-project/oxc (Copyright VoidZero Inc. and contributors, MIT License)
// - `prettier`: https://github.com/prettier/eslint-plugin-prettier and
//   https://github.com/prettier/prettier-linter-helpers (Copyright Andres Suarez and Teddy Katz, MIT License)
