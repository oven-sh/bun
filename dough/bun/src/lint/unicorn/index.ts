"use on demand";
"use among threads";
import { Vec } from "../../../rust/vec.ts";
import type { OfU32 } from "../../common/manuals.ts";
import type { Class, Func } from "../ast/decl.ts";
import type { Expr } from "../ast/expr.ts";
import type { Name } from "../ast/name.ts";
import type { RuleEntry } from "../runner.ts";
import { RuleOf, RuleOfNullable } from "../../model/lint/runner.ts";
import type { SemanticSymbol } from "../semantic/index.ts";
import type { IdMap, IdSet } from "../types/id-set.ts";
import { CatchErrorName } from "./rules/unicorn-catch-error-name.ts";
import { ConsistentAssert } from "./rules/unicorn-consistent-assert.ts";
import { ConsistentDateClone } from "./rules/unicorn-consistent-date-clone.ts";
import { ConsistentEmptyArraySpread } from "./rules/unicorn-consistent-empty-array-spread.ts";
import { ConsistentExistenceIndexCheck } from "./rules/unicorn-consistent-existence-index-check.ts";
import {
  ConsistentFunctionScoping,
  type State as RulesUnicornConsistentFunctionScopingState,
} from "./rules/unicorn-consistent-function-scoping.ts";
import { ConsistentTemplateLiteralEscape } from "./rules/unicorn-consistent-template-literal-escape.ts";
import { CustomErrorDefinition } from "./rules/unicorn-custom-error-definition.ts";
import { EmptyBraceSpaces } from "./rules/unicorn-empty-brace-spaces.ts";
import { ErrorMessage } from "./rules/unicorn-error-message.ts";
import { EscapeCase } from "./rules/unicorn-escape-case.ts";
import { ExplicitLengthCheck } from "./rules/unicorn-explicit-length-check.ts";
import { ExplicitTimerDelay } from "./rules/unicorn-explicit-timer-delay.ts";
import { FilenameCase } from "./rules/unicorn-filename-case.ts";
import { ImportStyle } from "./rules/unicorn-import-style.ts";
import { MaxNestedCalls, type State as RulesUnicornMaxNestedCallsState } from "./rules/unicorn-max-nested-calls.ts";
import { NewForBuiltins } from "./rules/unicorn-new-for-builtins.ts";
import { NoAbusiveEslintDisable } from "./rules/unicorn-no-abusive-eslint-disable.ts";
import { NoAccessorRecursion, type State as RulesUnicornNoAccessorRecursionState } from "./rules/unicorn-no-accessor-recursion.ts";
import { NoAnonymousDefaultExport } from "./rules/unicorn-no-anonymous-default-export.ts";
import { NoArrayCallbackReference } from "./rules/unicorn-no-array-callback-reference.ts";
import { NoArrayFillWithReferenceType } from "./rules/unicorn-no-array-fill-with-reference-type.ts";
import { NoArrayForEach } from "./rules/unicorn-no-array-for-each.ts";
import { NoArrayMethodThisArgument } from "./rules/unicorn-no-array-method-this-argument.ts";
import { NoArrayReduce } from "./rules/unicorn-no-array-reduce.ts";
import { NoArrayReverse } from "./rules/unicorn-no-array-reverse.ts";
import { NoArraySort } from "./rules/unicorn-no-array-sort.ts";
import { NoAwaitExpressionMember } from "./rules/unicorn-no-await-expression-member.ts";
import { NoAwaitInPromiseMethods } from "./rules/unicorn-no-await-in-promise-methods.ts";
import { NoConfusingArrayWith } from "./rules/unicorn-no-confusing-array-with.ts";
import { NoConsoleSpaces } from "./rules/unicorn-no-console-spaces.ts";
import { NoDocumentCookie } from "./rules/unicorn-no-document-cookie.ts";
import { NoEmptyFile } from "./rules/unicorn-no-empty-file.ts";
import { NoHexEscape } from "./rules/unicorn-no-hex-escape.ts";
import { NoImmediateMutation } from "./rules/unicorn-no-immediate-mutation.ts";
import { NoInstanceofArray } from "./rules/unicorn-no-instanceof-array.ts";
import { NoInstanceofBuiltins } from "./rules/unicorn-no-instanceof-builtins.ts";
import { type Method, NoInvalidFetchOptions } from "./rules/unicorn-no-invalid-fetch-options.ts";
import { NoInvalidRemoveEventListener } from "./rules/unicorn-no-invalid-remove-event-listener.ts";
import { NoLengthAsSliceEnd } from "./rules/unicorn-no-length-as-slice-end.ts";
import { NoLonelyIf } from "./rules/unicorn-no-lonely-if.ts";
import { NoMagicArrayFlatDepth } from "./rules/unicorn-no-magic-array-flat-depth.ts";
import { NoNegatedCondition } from "./rules/unicorn-no-negated-condition.ts";
import { NoNegationInEqualityCheck } from "./rules/unicorn-no-negation-in-equality-check.ts";
import { NoNestedTernary } from "./rules/unicorn-no-nested-ternary.ts";
import { NoNewArray } from "./rules/unicorn-no-new-array.ts";
import { NoNewBuffer } from "./rules/unicorn-no-new-buffer.ts";
import { NoNull } from "./rules/unicorn-no-null.ts";
import { NoObjectAsDefaultParameter } from "./rules/unicorn-no-object-as-default-parameter.ts";
import { NoProcessExit, type State as RulesUnicornNoProcessExitState } from "./rules/unicorn-no-process-exit.ts";
import { NoSinglePromiseInPromiseMethods } from "./rules/unicorn-no-single-promise-in-promise-methods.ts";
import { NoStaticOnlyClass } from "./rules/unicorn-no-static-only-class.ts";
import { NoThenable, type State as RulesUnicornNoThenableState } from "./rules/unicorn-no-thenable.ts";
import { NoThisAssignment } from "./rules/unicorn-no-this-assignment.ts";
import "./rules/unicorn-no-typeof-undefined.ts";
import { NoUnnecessaryArrayFlatDepth } from "./rules/unicorn-no-unnecessary-array-flat-depth.ts";
import {
  NoUnnecessaryArraySpliceCountFalse,
  NoUnnecessaryArraySpliceCountTrue,
} from "./rules/unicorn-no-unnecessary-array-splice-count.ts";
import { NoUnnecessaryAwait } from "./rules/unicorn-no-unnecessary-await.ts";
import { NoUnreadableArrayDestructuring } from "./rules/unicorn-no-unreadable-array-destructuring.ts";
import { NoUnreadableIife } from "./rules/unicorn-no-unreadable-iife.ts";
import { NoUselessCollectionArgument } from "./rules/unicorn-no-useless-collection-argument.ts";
import { NoUselessErrorCaptureStackTrace } from "./rules/unicorn-no-useless-error-capture-stack-trace.ts";
import { NoUselessFallbackInSpread } from "./rules/unicorn-no-useless-fallback-in-spread.ts";
import { NoUselessIteratorToArray } from "./rules/unicorn-no-useless-iterator-to-array.ts";
import { NoUselessLengthCheck } from "./rules/unicorn-no-useless-length-check.ts";
import {
  NoUselessPromiseResolveReject,
  type State as RulesUnicornNoUselessPromiseResolveRejectState,
} from "./rules/unicorn-no-useless-promise-resolve-reject.ts";
import { NoUselessSpread } from "./rules/unicorn-no-useless-spread.ts";
import { NoUselessSwitchCase } from "./rules/unicorn-no-useless-switch-case.ts";
import { NoTypeofUndefined, NoUselessUndefined, type UnicornNoUselessUndefinedState } from "./rules/unicorn-no-useless-undefined.ts";
import { NoZeroFractions } from "./rules/unicorn-no-zero-fractions.ts";
import { NumberLiteralCase } from "./rules/unicorn-number-literal-case.ts";
import { NumericSeparatorsStyle } from "./rules/unicorn-numeric-separators-style.ts";
import { PreferAddEventListener } from "./rules/unicorn-prefer-add-event-listener.ts";
import { PreferArrayFind } from "./rules/unicorn-prefer-array-find.ts";
import { PreferArrayFlat } from "./rules/unicorn-prefer-array-flat.ts";
import { PreferArrayFlatMap } from "./rules/unicorn-prefer-array-flat-map.ts";
import { PreferArrayIndexOf } from "./rules/unicorn-prefer-array-index-of.ts";
import { PreferArraySome } from "./rules/unicorn-prefer-array-some.ts";
import { PreferAt } from "./rules/unicorn-prefer-at.ts";
import { PreferBigintLiterals } from "./rules/unicorn-prefer-bigint-literals.ts";
import { PreferBlobReadingMethods } from "./rules/unicorn-prefer-blob-reading-methods.ts";
import { PreferClassFields } from "./rules/unicorn-prefer-class-fields.ts";
import { PreferClasslistToggle } from "./rules/unicorn-prefer-classlist-toggle.ts";
import { PreferCodePoint } from "./rules/unicorn-prefer-code-point.ts";
import { PreferDateNow } from "./rules/unicorn-prefer-date-now.ts";
import { PreferDefaultParameters } from "./rules/unicorn-prefer-default-parameters.ts";
import { PreferDomNodeAppend } from "./rules/unicorn-prefer-dom-node-append.ts";
import { PreferDomNodeDataset } from "./rules/unicorn-prefer-dom-node-dataset.ts";
import { PreferDomNodeRemove } from "./rules/unicorn-prefer-dom-node-remove.ts";
import { PreferDomNodeTextContent } from "./rules/unicorn-prefer-dom-node-text-content.ts";
import { PreferEventTarget } from "./rules/unicorn-prefer-event-target.ts";
import { PreferExportFrom, type State as RulesUnicornPreferExportFromState } from "./rules/unicorn-prefer-export-from.ts";
import { PreferGlobalThis } from "./rules/unicorn-prefer-global-this.ts";
import { PreferImportMetaProperties } from "./rules/unicorn-prefer-import-meta-properties.ts";
import { PreferIncludes } from "./rules/unicorn-prefer-includes.ts";
import { PreferKeyboardEventKey } from "./rules/unicorn-prefer-keyboard-event-key.ts";
import { PreferLogicalOperatorOverTernary } from "./rules/unicorn-prefer-logical-operator-over-ternary.ts";
import { PreferMathMinMax } from "./rules/unicorn-prefer-math-min-max.ts";
import { PreferMathTrunc } from "./rules/unicorn-prefer-math-trunc.ts";
import { PreferModernDomApis } from "./rules/unicorn-prefer-modern-dom-apis.ts";
import { PreferModernMathApis } from "./rules/unicorn-prefer-modern-math-apis.ts";
import { PreferModule, type State as RulesUnicornPreferModuleState } from "./rules/unicorn-prefer-module.ts";
import { PreferNativeCoercionFunctions } from "./rules/unicorn-prefer-native-coercion-functions.ts";
import { PreferNegativeIndex } from "./rules/unicorn-prefer-negative-index.ts";
import { PreferNodeProtocol } from "./rules/unicorn-prefer-node-protocol.ts";
import { PreferNumberCoercion } from "./rules/unicorn-prefer-number-coercion.ts";
import { PreferNumberProperties, type State as RulesUnicornPreferNumberPropertiesState } from "./rules/unicorn-prefer-number-properties.ts";
import { PreferObjectFromEntries } from "./rules/unicorn-prefer-object-from-entries.ts";
import { PreferOptionalCatchBinding } from "./rules/unicorn-prefer-optional-catch-binding.ts";
import { PreferPrototypeMethods } from "./rules/unicorn-prefer-prototype-methods.ts";
import { PreferQuerySelector } from "./rules/unicorn-prefer-query-selector.ts";
import { PreferReflectApply } from "./rules/unicorn-prefer-reflect-apply.ts";
import { PreferRegexpTest } from "./rules/unicorn-prefer-regexp-test.ts";
import { PreferResponseStaticJson } from "./rules/unicorn-prefer-response-static-json.ts";
import { PreferSetHas, type State as RulesUnicornPreferSetHasState } from "./rules/unicorn-prefer-set-has.ts";
import { PreferSetSize } from "./rules/unicorn-prefer-set-size.ts";
import { PreferSingleCall } from "./rules/unicorn-prefer-single-call.ts";
import { PreferSpread } from "./rules/unicorn-prefer-spread.ts";
import { PreferStringRaw } from "./rules/unicorn-prefer-string-raw.ts";
import { PreferStringReplaceAll } from "./rules/unicorn-prefer-string-replace-all.ts";
import { PreferStringSlice } from "./rules/unicorn-prefer-string-slice.ts";
import { PreferStringStartsEndsWith } from "./rules/unicorn-prefer-string-starts-ends-with.ts";
import { PreferStringTrimStartEnd } from "./rules/unicorn-prefer-string-trim-start-end.ts";
import { PreferStructuredClone } from "./rules/unicorn-prefer-structured-clone.ts";
import { PreferTernary } from "./rules/unicorn-prefer-ternary.ts";
import { PreferTopLevelAwait, type State as RulesUnicornPreferTopLevelAwaitState } from "./rules/unicorn-prefer-top-level-await.ts";
import { PreferTypeError } from "./rules/unicorn-prefer-type-error.ts";
import { RelativeUrlStyle } from "./rules/unicorn-relative-url-style.ts";
import { RequireArrayJoinSeparator } from "./rules/unicorn-require-array-join-separator.ts";
import { RequireModuleAttributes } from "./rules/unicorn-require-module-attributes.ts";
import { RequireModuleSpecifiers } from "./rules/unicorn-require-module-specifiers.ts";
import { RequireNumberToFixedDigitsArgument } from "./rules/unicorn-require-number-to-fixed-digits-argument.ts";
import { RequirePostMessageTargetOrigin } from "./rules/unicorn-require-post-message-target-origin.ts";
import { SwitchCaseBraces } from "./rules/unicorn-switch-case-braces.ts";
import { SwitchCaseBreakPosition } from "./rules/unicorn-switch-case-break-position.ts";
import { TextEncodingIdentifierCase } from "./rules/unicorn-text-encoding-identifier-case.ts";
import { ThrowNewError } from "./rules/unicorn-throw-new-error.ts";
import type { AncestorMemo } from "../utils/ancestor-memo.ts";
import type { HashMap } from "../../model/std/collections/hash/map.ts";

/** Sorted by name. */
export const RULES: Lasting<RuleEntry[]> = [
  new RuleOf(CatchErrorName),
  new RuleOf(ConsistentAssert),
  new RuleOf(ConsistentDateClone),
  new RuleOf(ConsistentEmptyArraySpread),
  new RuleOf(ConsistentExistenceIndexCheck),
  new RuleOf<typeof ConsistentFunctionScoping, Pinned<RulesUnicornConsistentFunctionScopingState>>(ConsistentFunctionScoping),
  new RuleOf(ConsistentTemplateLiteralEscape),
  new RuleOf(CustomErrorDefinition),
  new RuleOf(EmptyBraceSpaces),
  new RuleOf(ErrorMessage),
  new RuleOf(EscapeCase),
  new RuleOf<typeof ExplicitLengthCheck, Pinned<AncestorMemo<boolean>>>(ExplicitLengthCheck),
  new RuleOf(ExplicitTimerDelay),
  new RuleOfNullable<typeof FilenameCase, string | null>(FilenameCase),
  new RuleOf(ImportStyle),
  new RuleOf<typeof MaxNestedCalls, Pinned<RulesUnicornMaxNestedCallsState>>(MaxNestedCalls),
  new RuleOf(NewForBuiltins),
  new RuleOf(NoAbusiveEslintDisable),
  new RuleOf<typeof NoAccessorRecursion, Pinned<RulesUnicornNoAccessorRecursionState>>(NoAccessorRecursion),
  new RuleOf(NoAnonymousDefaultExport),
  new RuleOf(NoArrayCallbackReference),
  new RuleOf(NoArrayFillWithReferenceType),
  new RuleOf<typeof NoArrayForEach, Name>(NoArrayForEach),
  new RuleOf(NoArrayMethodThisArgument),
  new RuleOf<typeof NoArrayReduce, [Name, Name, Name, Name]>(NoArrayReduce),
  new RuleOf<typeof NoArrayReverse, Name>(NoArrayReverse),
  new RuleOf(NoArraySort),
  new RuleOf(NoAwaitExpressionMember),
  new RuleOf(NoAwaitInPromiseMethods),
  new RuleOf<typeof NoConfusingArrayWith, Name>(NoConfusingArrayWith),
  new RuleOf(NoConsoleSpaces),
  new RuleOf<typeof NoDocumentCookie, Pinned<IdMap<SemanticSymbol, boolean>>>(NoDocumentCookie),
  new RuleOf(NoEmptyFile),
  new RuleOf(NoHexEscape),
  new RuleOf(NoImmediateMutation),
  new RuleOf(NoInstanceofArray),
  new RuleOf(NoInstanceofBuiltins),
  new RuleOf<typeof NoInvalidFetchOptions, [Pinned<IdMap<SemanticSymbol, Method | null>>, Pinned<IdMap<SemanticSymbol, Method | null>>]>(
    NoInvalidFetchOptions,
  ),
  new RuleOf<typeof NoInvalidRemoveEventListener, Name>(NoInvalidRemoveEventListener),
  new RuleOf<typeof NoLengthAsSliceEnd, Name>(NoLengthAsSliceEnd),
  new RuleOf(NoLonelyIf),
  new RuleOf<typeof NoMagicArrayFlatDepth, Name>(NoMagicArrayFlatDepth),
  new RuleOf(NoNegatedCondition),
  new RuleOf(NoNegationInEqualityCheck),
  new RuleOf(NoNestedTernary),
  new RuleOf(NoNewArray),
  new RuleOf(NoNewBuffer),
  new RuleOf<typeof NoNull, Pinned<HashMap<u32, boolean, typeof OfU32>>>(NoNull),
  new RuleOf(NoObjectAsDefaultParameter),
  new RuleOf<typeof NoProcessExit, Pinned<RulesUnicornNoProcessExitState>>(NoProcessExit),
  new RuleOf(NoSinglePromiseInPromiseMethods),
  new RuleOf(NoStaticOnlyClass),
  new RuleOf<typeof NoThenable, Pinned<RulesUnicornNoThenableState>>(NoThenable),
  new RuleOf(NoThisAssignment),
  new RuleOf(NoTypeofUndefined),
  new RuleOf(NoUnnecessaryArrayFlatDepth),
  new RuleOf<typeof NoUnnecessaryArraySpliceCountFalse, [Name, Name]>(NoUnnecessaryArraySpliceCountFalse),
  new RuleOf(NoUnnecessaryAwait),
  new RuleOf<typeof NoUnnecessaryArraySpliceCountTrue, [Name, Name]>(NoUnnecessaryArraySpliceCountTrue),
  new RuleOf(NoUnreadableArrayDestructuring),
  new RuleOf(NoUnreadableIife),
  new RuleOf(NoUselessCollectionArgument),
  new RuleOf<typeof NoUselessErrorCaptureStackTrace, Pinned<AncestorMemo<Class | null, Class | null | undefined>>>(
    NoUselessErrorCaptureStackTrace,
  ),
  new RuleOf(NoUselessFallbackInSpread),
  new RuleOf(NoUselessIteratorToArray),
  new RuleOf(NoUselessLengthCheck),
  new RuleOf<typeof NoUselessPromiseResolveReject, RulesUnicornNoUselessPromiseResolveRejectState>(NoUselessPromiseResolveReject),
  new RuleOf<typeof NoUselessSpread, Pinned<IdSet<Expr>>>(NoUselessSpread),
  new RuleOf(NoUselessSwitchCase),
  new RuleOf<typeof NoUselessUndefined, Pinned<UnicornNoUselessUndefinedState>>(NoUselessUndefined),
  new RuleOf(NoZeroFractions),
  new RuleOf(NumberLiteralCase),
  new RuleOf<typeof NumericSeparatorsStyle, true, Pinned<NumericSeparatorsStyle>>(NumericSeparatorsStyle),
  new RuleOf(PreferAddEventListener),
  new RuleOf(PreferArrayFind),
  new RuleOf(PreferArrayFlat),
  new RuleOf<typeof PreferArrayFlatMap, [Name, Name]>(PreferArrayFlatMap),
  new RuleOf(PreferArrayIndexOf),
  new RuleOf<typeof PreferArraySome, Pinned<AncestorMemo<boolean>>>(PreferArraySome),
  new RuleOf(PreferAt),
  new RuleOf(PreferBigintLiterals),
  new RuleOf<typeof PreferBlobReadingMethods, [Name, Name]>(PreferBlobReadingMethods),
  new RuleOf(PreferClassFields),
  new RuleOf(PreferClasslistToggle),
  new RuleOf<typeof PreferCodePoint, [Name, Name]>(PreferCodePoint),
  new RuleOf(PreferDateNow),
  new RuleOf(PreferDefaultParameters),
  new RuleOf(PreferDomNodeAppend),
  new RuleOf(PreferDomNodeDataset),
  new RuleOf(PreferDomNodeRemove),
  new RuleOf(PreferDomNodeTextContent),
  new RuleOf(PreferEventTarget),
  new RuleOf<typeof PreferExportFrom, RulesUnicornPreferExportFromState>(PreferExportFrom),
  new RuleOf(PreferGlobalThis),
  new RuleOf<
    typeof PreferImportMetaProperties,
    [
      [Pinned<IdMap<SemanticSymbol, boolean>>, Pinned<IdMap<SemanticSymbol, boolean>>],
      [Pinned<IdMap<SemanticSymbol, boolean>>, Pinned<IdMap<SemanticSymbol, boolean>>],
    ]
  >(PreferImportMetaProperties),
  new RuleOf(PreferIncludes),
  new RuleOf<typeof PreferKeyboardEventKey, Pinned<AncestorMemo<Func>>>(PreferKeyboardEventKey),
  new RuleOf(PreferLogicalOperatorOverTernary),
  new RuleOf(PreferMathMinMax),
  new RuleOf(PreferMathTrunc),
  new RuleOf<typeof PreferModernDomApis, [Name, Name, Name, Name]>(PreferModernDomApis),
  new RuleOf<typeof PreferModernMathApis, Name>(PreferModernMathApis),
  new RuleOf<typeof PreferModule, Pinned<RulesUnicornPreferModuleState>>(PreferModule),
  new RuleOf(PreferNativeCoercionFunctions),
  new RuleOf(PreferNegativeIndex),
  new RuleOf(PreferNodeProtocol),
  new RuleOf<typeof PreferNumberCoercion, [Name, Name]>(PreferNumberCoercion),
  new RuleOf<typeof PreferNumberProperties, Pinned<RulesUnicornPreferNumberPropertiesState>>(PreferNumberProperties),
  new RuleOf<typeof PreferObjectFromEntries, true, Pinned<PreferObjectFromEntries>>(PreferObjectFromEntries),
  new RuleOf(PreferOptionalCatchBinding),
  new RuleOf<typeof PreferPrototypeMethods, [Name, Name, Name]>(PreferPrototypeMethods),
  new RuleOf<typeof PreferQuerySelector, [Name, Name, Name, Name]>(PreferQuerySelector),
  new RuleOf<typeof PreferReflectApply, [Name, Name]>(PreferReflectApply),
  new RuleOf(PreferRegexpTest),
  new RuleOf(PreferResponseStaticJson),
  new RuleOf<typeof PreferSetHas, Pinned<RulesUnicornPreferSetHasState>>(PreferSetHas),
  new RuleOf(PreferSetSize),
  new RuleOf<typeof PreferSingleCall, [Name, Name, Name, Name, Name]>(PreferSingleCall),
  new RuleOf<typeof PreferSpread, [Name, Name, Name, Name]>(PreferSpread),
  new RuleOf<typeof PreferStringRaw, Pinned<Vec<u32>>>(PreferStringRaw),
  new RuleOf<typeof PreferStringReplaceAll, [Name, Name]>(PreferStringReplaceAll),
  new RuleOf(PreferStringSlice),
  new RuleOf(PreferStringStartsEndsWith),
  new RuleOf<typeof PreferStringTrimStartEnd, [Name, Name]>(PreferStringTrimStartEnd),
  new RuleOf(PreferStructuredClone),
  new RuleOfNullable<typeof PreferTernary, Pinned<Vec<u32>> | null>(PreferTernary),
  new RuleOf<typeof PreferTopLevelAwait, RulesUnicornPreferTopLevelAwaitState>(PreferTopLevelAwait),
  new RuleOf(PreferTypeError),
  new RuleOf(RelativeUrlStyle),
  new RuleOf<typeof RequireArrayJoinSeparator, [Name, Name]>(RequireArrayJoinSeparator),
  new RuleOf(RequireModuleAttributes),
  new RuleOf(RequireModuleSpecifiers),
  new RuleOf<typeof RequireNumberToFixedDigitsArgument, Name>(RequireNumberToFixedDigitsArgument),
  new RuleOf<typeof RequirePostMessageTargetOrigin, Name>(RequirePostMessageTargetOrigin),
  new RuleOf(SwitchCaseBraces),
  new RuleOf(SwitchCaseBreakPosition),
  new RuleOf(TextEncodingIdentifierCase),
  new RuleOf(ThrowNewError),
];

// From src/lint/unicorn/lib.rs:
// oxlint's `unicorn` rules. Each is a port of the oxlint 1.87 rule with the same name, with the same options, messages
// and report locations. They only run with an oxlint configuration.
// - https://github.com/oxc-project/oxc (Copyright VoidZero Inc. and contributors, MIT License)
// - which are ports of https://github.com/sindresorhus/eslint-plugin-unicorn (Copyright Sindre Sorhus, MIT License)
