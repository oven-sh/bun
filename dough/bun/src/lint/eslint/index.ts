"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { Vec } from "../../../rust/vec.ts";
import type { Expr } from "../ast/expr.ts";
import type { Name, OfNameName } from "../ast/name.ts";
import type { Stmt } from "../ast/stmt.ts";
import type { Node } from "../ast/walk.ts";
import { AccessorPairs } from "./rules/accessor-pairs.ts";
import { ArrayCallbackReturn, type State as RulesArrayCallbackReturnState } from "./rules/array-callback-return.ts";
import { ArrowBodyStyle, type State as RulesArrowBodyStyleState } from "./rules/arrow-body-style.ts";
import { BlockScopedVar, type State as RulesBlockScopedVarState } from "./rules/block-scoped-var.ts";
import { CallbackReturn, type State as RulesCallbackReturnState } from "./rules/callback-return.ts";
import { Camelcase, type State as RulesCamelcaseState } from "./rules/camelcase.ts";
import { CapitalizedComments } from "./rules/capitalized-comments.ts";
import { ClassMethodsUseThis, type State as RulesClassMethodsUseThisState } from "./rules/class-methods-use-this.ts";
import { Complexity, type State as RulesComplexityState } from "./rules/complexity.ts";
import { ConsistentReturn } from "./rules/consistent-return.ts";
import { ConsistentThis } from "./rules/consistent-this.ts";
import { ConstructorSuper, type State as RulesConstructorSuperState } from "./rules/constructor-super.ts";
import { type Check, Curly } from "./rules/curly.ts";
import { DefaultCase } from "./rules/default-case.ts";
import { DefaultCaseLast } from "./rules/default-case-last.ts";
import { DefaultParamLast } from "./rules/default-param-last.ts";
import { DotNotation } from "./rules/dot-notation.ts";
import { Eqeqeq } from "./rules/eqeqeq.ts";
import { ForDirection } from "./rules/for-direction.ts";
import { FuncNameMatching } from "./rules/func-name-matching.ts";
import { FuncNames } from "./rules/func-names.ts";
import { FuncStyle, type State as RulesFuncStyleState } from "./rules/func-style.ts";
import { GetterReturn } from "./rules/getter-return.ts";
import { GlobalRequire } from "./rules/global-require.ts";
import { GroupedAccessorPairs } from "./rules/grouped-accessor-pairs.ts";
import { GuardForIn } from "./rules/guard-for-in.ts";
import { HandleCallbackErr } from "./rules/handle-callback-err.ts";
import { IdList } from "./rules/id-denylist.ts";
import { IdLength } from "./rules/id-length.ts";
import { IdMatch, type State as RulesIdMatchState } from "./rules/id-match.ts";
import { InitDeclarations, type State as RulesInitDeclarationsState } from "./rules/init-declarations.ts";
import { LogicalAssignmentOperators } from "./rules/logical-assignment-operators.ts";
import { MaxClassesPerFile } from "./rules/max-classes-per-file.ts";
import { MaxDepth, type State as RulesMaxDepthState } from "./rules/max-depth.ts";
import { MaxLines } from "./rules/max-lines.ts";
import { type Counts, MaxLinesPerFunction } from "./rules/max-lines-per-function.ts";
import { MaxNestedCallbacks, type State as RulesMaxNestedCallbacksState } from "./rules/max-nested-callbacks.ts";
import { MaxParams } from "./rules/max-params.ts";
import { MaxStatements, type StatementsState } from "./rules/max-statements.ts";
import { NewCap } from "./rules/new-cap.ts";
import { NoAlert } from "./rules/no-alert.ts";
import { NoArrayConstructor } from "./rules/no-array-constructor.ts";
import { NoAsyncPromiseExecutor } from "./rules/no-async-promise-executor.ts";
import { NoAwaitInLoop } from "./rules/no-await-in-loop.ts";
import { NoBitwise } from "./rules/no-bitwise.ts";
import { NoBufferConstructor } from "./rules/no-buffer-constructor.ts";
import { NoCaller } from "./rules/no-caller.ts";
import { NoCaseDeclarations } from "./rules/no-case-declarations.ts";
import { NoCatchShadow } from "./rules/no-catch-shadow.ts";
import { NoClassAssign } from "./rules/no-class-assign.ts";
import { NoCompareNegZero } from "./rules/no-compare-neg-zero.ts";
import { NoCondAssign } from "./rules/no-cond-assign.ts";
import { NoConsole } from "./rules/no-console.ts";
import { NoConstAssign } from "./rules/no-const-assign.ts";
import { NoConstantBinaryExpression } from "./rules/no-constant-binary-expression.ts";
import { NoConstantCondition } from "./rules/no-constant-condition.ts";
import { NoConstructorReturn } from "./rules/no-constructor-return.ts";
import { NoContinue } from "./rules/no-continue.ts";
import { NoControlRegex } from "./rules/no-control-regex.ts";
import { NoDebugger } from "./rules/no-debugger.ts";
import { NoDeleteVar } from "./rules/no-delete-var.ts";
import { NoDivRegex } from "./rules/no-div-regex.ts";
import { NoDupeArgs } from "./rules/no-dupe-args.ts";
import { NoDupeClassMembers, type Seen } from "./rules/no-dupe-class-members.ts";
import { NoDupeElseIf } from "./rules/no-dupe-else-if.ts";
import { NoDupeKeys } from "./rules/no-dupe-keys.ts";
import { NoDuplicateCase } from "./rules/no-duplicate-case.ts";
import { type Entry, NoDuplicateImports } from "./rules/no-duplicate-imports.ts";
import { NoElseReturn } from "./rules/no-else-return.ts";
import { NoEmpty } from "./rules/no-empty.ts";
import { NoEmptyCharacterClass } from "./rules/no-empty-character-class.ts";
import { NoEmptyFunction } from "./rules/no-empty-function.ts";
import { NoEmptyPattern } from "./rules/no-empty-pattern.ts";
import { NoEmptyStaticBlock } from "./rules/no-empty-static-block.ts";
import { NoEqNull } from "./rules/no-eq-null.ts";
import { type Known as RulesNoEvalKnown, NoEval } from "./rules/no-eval.ts";
import { NoExAssign } from "./rules/no-ex-assign.ts";
import { NoExtendNative } from "./rules/no-extend-native.ts";
import { NoExtraBind } from "./rules/no-extra-bind.ts";
import { NoExtraBooleanCast } from "./rules/no-extra-boolean-cast.ts";
import { NoExtraLabel } from "./rules/no-extra-label.ts";
import { NoFallthrough } from "./rules/no-fallthrough.ts";
import { NoFuncAssign } from "./rules/no-func-assign.ts";
import { NoImplicitCoercion } from "./rules/no-implicit-coercion.ts";
import { NoImplicitGlobals } from "./rules/no-implicit-globals.ts";
import { NoImpliedEval } from "./rules/no-implied-eval.ts";
import { NoImportAssign } from "./rules/no-import-assign.ts";
import { NoInlineComments } from "./rules/no-inline-comments.ts";
import { NoInnerDeclarations } from "./rules/no-inner-declarations.ts";
import { NoInvalidRegexp } from "./rules/no-invalid-regexp.ts";
import { type Known as RulesNoInvalidThisKnown, NoInvalidThis } from "./rules/no-invalid-this.ts";
import { NoIrregularWhitespace } from "./rules/no-irregular-whitespace.ts";
import { NoIterator } from "./rules/no-iterator.ts";
import { NoLabelVar } from "./rules/no-label-var.ts";
import { NoLabels } from "./rules/no-labels.ts";
import { NoLoneBlocks } from "./rules/no-lone-blocks.ts";
import { NoLonelyIf } from "./rules/no-lonely-if.ts";
import { type Known as RulesNoLoopFuncKnown, NoLoopFunc } from "./rules/no-loop-func.ts";
import { NoLossOfPrecision } from "./rules/no-loss-of-precision.ts";
import { NoMagicNumbers } from "./rules/no-magic-numbers.ts";
import { NoMisleadingCharacterClass } from "./rules/no-misleading-character-class.ts";
import { NoMixedRequires } from "./rules/no-mixed-requires.ts";
import { NoMultiAssign } from "./rules/no-multi-assign.ts";
import { NoMultiStr } from "./rules/no-multi-str.ts";
import { NoNegatedCondition } from "./rules/no-negated-condition.ts";
import { NoNegatedInLhs } from "./rules/no-negated-in-lhs.ts";
import { NoNestedTernary } from "./rules/no-nested-ternary.ts";
import { NoNew } from "./rules/no-new.ts";
import { NoNewFunc } from "./rules/no-new-func.ts";
import { NoNewNativeNonconstructor } from "./rules/no-new-native-nonconstructor.ts";
import { NoNewObject } from "./rules/no-new-object.ts";
import { NoNewRequire } from "./rules/no-new-require.ts";
import { NoNewSymbol } from "./rules/no-new-symbol.ts";
import { NoNewWrappers } from "./rules/no-new-wrappers.ts";
import { NoNonoctalDecimalEscape } from "./rules/no-nonoctal-decimal-escape.ts";
import { NoObjCalls, type Oxlint } from "./rules/no-obj-calls.ts";
import { NoObjectConstructor } from "./rules/no-object-constructor.ts";
import { NoOctal } from "./rules/no-octal.ts";
import { NoOctalEscape } from "./rules/no-octal-escape.ts";
import { NoParamReassign } from "./rules/no-param-reassign.ts";
import { NoPathConcat } from "./rules/no-path-concat.ts";
import { NoPlusplus } from "./rules/no-plusplus.ts";
import { NoProcessEnv } from "./rules/no-process-env.ts";
import { NoProcessExit } from "./rules/no-process-exit.ts";
import { NoPromiseExecutorReturn } from "./rules/no-promise-executor-return.ts";
import { NoProto } from "./rules/no-proto.ts";
import { NoPrototypeBuiltins } from "./rules/no-prototype-builtins.ts";
import { NoRedeclare } from "./rules/no-redeclare.ts";
import { NoRegexSpaces } from "./rules/no-regex-spaces.ts";
import { NoRestrictedExports } from "./rules/no-restricted-exports.ts";
import { NoRestrictedGlobals } from "./rules/no-restricted-globals.ts";
import { NoRestrictedImports, type SideEffectImports } from "./rules/no-restricted-imports.ts";
import "./rules/no-restricted-imports-tables.ts";
import { NoRestrictedModules } from "./rules/no-restricted-modules.ts";
import { NoRestrictedProperties } from "./rules/no-restricted-properties.ts";
import { NoRestrictedSyntax } from "./rules/no-restricted-syntax.ts";
import { NoReturnAssign } from "./rules/no-return-assign.ts";
import { NoReturnAwait } from "./rules/no-return-await.ts";
import { NoScriptUrl } from "./rules/no-script-url.ts";
import { NoSelfAssign } from "./rules/no-self-assign.ts";
import { NoSelfCompare } from "./rules/no-self-compare.ts";
import { NoSequences } from "./rules/no-sequences.ts";
import { NoSetterReturn } from "./rules/no-setter-return.ts";
import { NoShadow } from "./rules/no-shadow.ts";
import { NoShadowRestrictedNames, type State as RulesNoShadowRestrictedNamesState } from "./rules/no-shadow-restricted-names.ts";
import { NoSparseArrays } from "./rules/no-sparse-arrays.ts";
import { NoSync } from "./rules/no-sync.ts";
import { NoTemplateCurlyInString } from "./rules/no-template-curly-in-string.ts";
import { NoTernary } from "./rules/no-ternary.ts";
import { NoThisBeforeSuper, type State as RulesNoThisBeforeSuperState } from "./rules/no-this-before-super.ts";
import { NoThrowLiteral } from "./rules/no-throw-literal.ts";
import { NoUnassignedVars } from "./rules/no-unassigned-vars.ts";
import { NoUndef } from "./rules/no-undef.ts";
import { NoUndefInit } from "./rules/no-undef-init.ts";
import { NoAssignFalse, NoAssignTrue, NoUndefined } from "./rules/no-undefined.ts";
import { NoUnderscoreDangle } from "./rules/no-underscore-dangle.ts";
import { NoUnexpectedMultiline } from "./rules/no-unexpected-multiline.ts";
import { NoUnmodifiedLoopCondition, type State as RulesNoUnmodifiedLoopConditionState } from "./rules/no-unmodified-loop-condition.ts";
import { NoUnneededTernary } from "./rules/no-unneeded-ternary.ts";
import { NoUnreachable, type State as RulesNoUnreachableState } from "./rules/no-unreachable.ts";
import { NoUnreachableLoop } from "./rules/no-unreachable-loop.ts";
import { NoUnsafeFinally, type State as RulesNoUnsafeFinallyState } from "./rules/no-unsafe-finally.ts";
import { NoUnsafeNegation } from "./rules/no-unsafe-negation.ts";
import { NoUnsafeOptionalChaining, type Outcome } from "./rules/no-unsafe-optional-chaining.ts";
import { NoUnusedExpressions } from "./rules/no-unused-expressions.ts";
import { type Labels, NoUnusedLabels } from "./rules/no-unused-labels.ts";
import {
  NoUnusedPrivateClassMembers,
  type State as RulesNoUnusedPrivateClassMembersState,
} from "./rules/no-unused-private-class-members.ts";
import { NoUnusedVars } from "./rules/no-unused-vars.ts";
import { type Initializers, NoUseBeforeDefine } from "./rules/no-use-before-define.ts";
import { NoUselessAssignment, type State as RulesNoUselessAssignmentState } from "./rules/no-useless-assignment.ts";
import { NoUselessBackreference } from "./rules/no-useless-backreference.ts";
import { NoUselessCall } from "./rules/no-useless-call.ts";
import { NoUselessCatch } from "./rules/no-useless-catch.ts";
import { NoUselessComputedKey } from "./rules/no-useless-computed-key.ts";
import { NoUselessConcat } from "./rules/no-useless-concat.ts";
import { NoUselessConstructor } from "./rules/no-useless-constructor.ts";
import { type Backslashes, NoUselessEscape } from "./rules/no-useless-escape.ts";
import { NoUselessRename } from "./rules/no-useless-rename.ts";
import { NoUselessReturn, type State as RulesNoUselessReturnState } from "./rules/no-useless-return.ts";
import { NoVar, type State as RulesNoVarState } from "./rules/no-var.ts";
import { NoVoid } from "./rules/no-void.ts";
import { NoWarningComments } from "./rules/no-warning-comments.ts";
import { NoWith } from "./rules/no-with.ts";
import { ObjectShorthand } from "./rules/object-shorthand.ts";
import { OneVar } from "./rules/one-var.ts";
import { OperatorAssignment } from "./rules/operator-assignment.ts";
import { PreferArrowCallback, type State as RulesPreferArrowCallbackState } from "./rules/prefer-arrow-callback.ts";
import { PreferConst } from "./rules/prefer-const.ts";
import { PreferDestructuring } from "./rules/prefer-destructuring.ts";
import { PreferExponentiationOperator } from "./rules/prefer-exponentiation-operator.ts";
import { PreferNamedCaptureGroup } from "./rules/prefer-named-capture-group.ts";
import { PreferNumericLiterals } from "./rules/prefer-numeric-literals.ts";
import { PreferObjectHasOwn } from "./rules/prefer-object-has-own.ts";
import { PreferObjectSpread } from "./rules/prefer-object-spread.ts";
import { PreferPromiseRejectErrors } from "./rules/prefer-promise-reject-errors.ts";
import { PreferReflect } from "./rules/prefer-reflect.ts";
import { PreferRegexLiterals } from "./rules/prefer-regex-literals.ts";
import { PreferRestParams, type State as RulesPreferRestParamsState } from "./rules/prefer-rest-params.ts";
import { PreferSpread } from "./rules/prefer-spread.ts";
import { PreferTemplate } from "./rules/prefer-template.ts";
import { PreserveCaughtError } from "./rules/preserve-caught-error.ts";
import { Radix } from "./rules/radix.ts";
import { RequireAtomicUpdates, type State as RulesRequireAtomicUpdatesState } from "./rules/require-atomic-updates.ts";
import { RequireAwait, type State as RulesRequireAwaitState } from "./rules/require-await.ts";
import { RequireUnicodeRegexp } from "./rules/require-unicode-regexp.ts";
import { RequireYield } from "./rules/require-yield.ts";
import { type Previous, SortImports } from "./rules/sort-imports.ts";
import { SortKeys } from "./rules/sort-keys.ts";
import { SortVars } from "./rules/sort-vars.ts";
import { type State as RulesStrictState, Strict } from "./rules/strict.ts";
import { SymbolDescription } from "./rules/symbol-description.ts";
import { UnicodeBom } from "./rules/unicode-bom.ts";
import { UseIsnan } from "./rules/use-isnan.ts";
import { ValidTypeof } from "./rules/valid-typeof.ts";
import { VarsOnTop } from "./rules/vars-on-top.ts";
import { Yoda } from "./rules/yoda.ts";
import type { RuleEntry } from "../runner.ts";
import { RuleMadeBy, RuleOf, RuleOfNullable } from "../../model/lint/runner.ts";
import type { EsNode } from "../selector/index.ts";
import type { ByName } from "../source.ts";
import type { Span } from "../span.ts";
import type { IdMap } from "../types/id-set.ts";
import type { AncestorMemo } from "../utils/ancestor-memo.ts";
import type { Constants } from "../utils/ast-utils.ts";
import type { Cow, OfCowU8s } from "../../model/alloc/borrow.ts";
import type { HashMap } from "../../model/std/collections/hash/map.ts";
import type { HashSet } from "../../model/std/collections/hash/set.ts";
import type { FnKind } from "../../sema/hir.ts";
import "../semantic/order.ts";
import "../semantic/references.ts";
import "../tokens/scan.ts";
import "../../model/lint/ast.ts";

/** Sorted by name. */
export const RULES: Lasting<RuleEntry[]> = [
  new RuleOf(AccessorPairs),
  new RuleOf<typeof ArrayCallbackReturn, Pinned<RulesArrayCallbackReturnState>>(ArrayCallbackReturn),
  new RuleOf<typeof ArrowBodyStyle, Pinned<RulesArrowBodyStyleState>>(ArrowBodyStyle),
  new RuleOf<typeof BlockScopedVar, Pinned<RulesBlockScopedVarState>>(BlockScopedVar),
  new RuleOf<typeof CallbackReturn, Pinned<RulesCallbackReturnState>, Pinned<CallbackReturn>>(CallbackReturn),
  new RuleOf<typeof Camelcase, Pinned<RulesCamelcaseState>>(Camelcase),
  new RuleOf<typeof CapitalizedComments, true, Pinned<CapitalizedComments>>(CapitalizedComments),
  new RuleOf<typeof ClassMethodsUseThis, Pinned<RulesClassMethodsUseThisState>>(ClassMethodsUseThis),
  new RuleOf<typeof Complexity, Pinned<RulesComplexityState>>(Complexity),
  new RuleOf(ConsistentReturn),
  new RuleOf(ConsistentThis),
  new RuleOf<typeof ConstructorSuper, Pinned<RulesConstructorSuperState>>(ConstructorSuper),
  new RuleOf<typeof Curly, Pinned<Vec<Check>>>(Curly),
  new RuleOf(DefaultCase),
  new RuleOf(DefaultCaseLast),
  new RuleOf(DefaultParamLast),
  new RuleOf(DotNotation),
  new RuleOf(Eqeqeq),
  new RuleOf(ForDirection),
  new RuleOf(FuncNameMatching),
  new RuleOf<typeof FuncNames, Pinned<AncestorMemo<Name | null, Name | null | undefined>>>(FuncNames),
  new RuleOf<typeof FuncStyle, Pinned<RulesFuncStyleState>>(FuncStyle),
  new RuleOf(GetterReturn),
  new RuleOf<typeof GlobalRequire, Pinned<AncestorMemo<true>>>(GlobalRequire),
  new RuleOf(GroupedAccessorPairs),
  new RuleOf(GuardForIn),
  new RuleOf(HandleCallbackErr),
  new RuleMadeBy(IdList.META(true), IdList.ON(true), it => IdList.new(it, true)),
  new RuleMadeBy(IdList.META(false), IdList.ON(false), it => IdList.new(it, false)),
  new RuleOf<typeof IdLength, Pinned<ByName<boolean, Vec<boolean>>>>(IdLength),
  new RuleOf<typeof IdMatch, Pinned<RulesIdMatchState>>(IdMatch),
  new RuleOf<typeof InitDeclarations, Pinned<RulesInitDeclarationsState>>(InitDeclarations),
  new RuleOf<typeof LogicalAssignmentOperators, Pinned<AncestorMemo<true>>>(LogicalAssignmentOperators),
  new RuleOf<typeof MaxClassesPerFile, usize>(MaxClassesPerFile),
  new RuleOf<typeof MaxDepth, Pinned<RulesMaxDepthState>>(MaxDepth),
  new RuleOf(MaxLines),
  new RuleOf<typeof MaxLinesPerFunction, Pinned<Counts>>(MaxLinesPerFunction),
  new RuleOf<typeof MaxNestedCallbacks, Pinned<RulesMaxNestedCallbacksState>>(MaxNestedCallbacks),
  new RuleOf(MaxParams),
  new RuleOf<typeof MaxStatements, Pinned<StatementsState>>(MaxStatements),
  new RuleOf<typeof NewCap, true, Pinned<NewCap>>(NewCap),
  new RuleOf<typeof NoAlert, [Name | null, Name | null, Name | null]>(NoAlert),
  new RuleOf(NoArrayConstructor),
  new RuleOf(NoAsyncPromiseExecutor),
  new RuleOf<typeof NoAwaitInLoop, Pinned<AncestorMemo<boolean>>>(NoAwaitInLoop),
  new RuleOf(NoBitwise),
  new RuleOf(NoBufferConstructor),
  new RuleOf(NoCaller),
  new RuleOf(NoCaseDeclarations),
  new RuleOfNullable<typeof NoCatchShadow, Pinned<HashSet<Name, typeof OfNameName>> | null>(NoCatchShadow),
  new RuleOf(NoClassAssign),
  new RuleOf(NoCompareNegZero),
  new RuleOf<typeof NoCondAssign, Pinned<AncestorMemo<string | null, string | null | undefined>>>(NoCondAssign),
  new RuleOf<typeof NoConsole, Name>(NoConsole),
  new RuleOf(NoConstAssign),
  new RuleOf<typeof NoConstantBinaryExpression, Pinned<Constants>>(NoConstantBinaryExpression),
  new RuleOf(NoConstantCondition),
  new RuleOf(NoConstructorReturn),
  new RuleOf(NoContinue),
  new RuleOfNullable<typeof NoControlRegex, Name | null>(NoControlRegex),
  new RuleOf(NoDebugger),
  new RuleOf(NoDeleteVar),
  new RuleOf(NoDivRegex),
  new RuleOf(NoDupeArgs),
  new RuleOf<typeof NoDupeClassMembers, Pinned<Seen>>(NoDupeClassMembers),
  new RuleOf(NoDupeElseIf),
  new RuleOf<typeof NoDupeKeys, Pinned<HashMap<Cow<Bytes, Pinned<Buf>>, [u8, Span], typeof OfCowU8s>>>(NoDupeKeys),
  new RuleOf(NoDuplicateCase),
  new RuleOf<typeof NoDuplicateImports, Pinned<Vec<Entry>>>(NoDuplicateImports),
  new RuleOf(NoElseReturn),
  new RuleOf(NoEmpty),
  new RuleOf(NoEmptyCharacterClass),
  new RuleOf(NoEmptyFunction),
  new RuleOf(NoEmptyPattern),
  new RuleOf(NoEmptyStaticBlock),
  new RuleOf(NoEqNull),
  new RuleOf<typeof NoEval, Pinned<RulesNoEvalKnown>>(NoEval),
  new RuleOf(NoExAssign),
  new RuleOf(NoExtendNative),
  new RuleOf(NoExtraBind),
  new RuleOf<typeof NoExtraBooleanCast, Pinned<AncestorMemo<boolean>>>(NoExtraBooleanCast),
  new RuleOf<typeof NoExtraLabel, Pinned<AncestorMemo<Stmt | null, Stmt | null | undefined>>>(NoExtraLabel),
  new RuleOf(NoFallthrough),
  new RuleOf(NoFuncAssign),
  new RuleOf(NoAssignFalse),
  new RuleOf<typeof NoImplicitCoercion, true, Pinned<NoImplicitCoercion>>(NoImplicitCoercion),
  new RuleOf(NoImplicitGlobals),
  new RuleOf<typeof NoImpliedEval, [Name, Name, Name]>(NoImpliedEval),
  new RuleOfNullable<typeof NoImportAssign, boolean | null>(NoImportAssign),
  new RuleOf(NoInlineComments),
  new RuleOf<typeof NoInnerDeclarations, Pinned<AncestorMemo<FnKind>>>(NoInnerDeclarations),
  new RuleOf(NoInvalidRegexp),
  new RuleOf<typeof NoInvalidThis, Pinned<RulesNoInvalidThisKnown>>(NoInvalidThis),
  new RuleOf(NoIrregularWhitespace),
  new RuleOf(NoIterator),
  new RuleOf(NoLabelVar),
  new RuleOf<typeof NoLabels, Pinned<HashMap<Name, Pinned<Vec<boolean>>, typeof OfNameName>>>(NoLabels),
  new RuleOf(NoLoneBlocks),
  new RuleOf(NoLonelyIf),
  new RuleOf<typeof NoLoopFunc, Pinned<RulesNoLoopFuncKnown>>(NoLoopFunc),
  new RuleOf(NoLossOfPrecision),
  new RuleOf(NoMagicNumbers),
  new RuleOf<typeof NoMisleadingCharacterClass, Pinned<Vec<Expr>>>(NoMisleadingCharacterClass),
  new RuleOf(NoMixedRequires),
  new RuleOf(NoMultiAssign),
  new RuleOf<typeof NoMultiStr, Pinned<Vec<u32>>>(NoMultiStr),
  new RuleOf(NoAssignTrue),
  new RuleOf(NoNegatedCondition),
  new RuleOf(NoNegatedInLhs),
  new RuleOf(NoNestedTernary),
  new RuleOf(NoNew),
  new RuleOf(NoNewFunc),
  new RuleOf(NoNewNativeNonconstructor),
  new RuleOf(NoNewObject),
  new RuleOf(NoNewRequire),
  new RuleOf(NoNewSymbol),
  new RuleOf(NoNewWrappers),
  new RuleOf<typeof NoNonoctalDecimalEscape, Pinned<Vec<u32>>>(NoNonoctalDecimalEscape),
  new RuleOfNullable<typeof NoObjCalls, Pinned<Oxlint> | null>(NoObjCalls),
  new RuleOf(NoObjectConstructor),
  new RuleOf(NoOctal),
  new RuleOf(NoOctalEscape),
  new RuleOf<typeof NoParamReassign, Pinned<AncestorMemo<boolean>>>(NoParamReassign),
  new RuleOf(NoPathConcat),
  new RuleOf<typeof NoPlusplus, Pinned<AncestorMemo<boolean>>>(NoPlusplus),
  new RuleOf(NoProcessEnv),
  new RuleOf(NoProcessExit),
  new RuleOf(NoPromiseExecutorReturn),
  new RuleOf(NoProto),
  new RuleOf(NoPrototypeBuiltins),
  new RuleOf<typeof NoRedeclare, boolean>(NoRedeclare),
  new RuleOf(NoRegexSpaces),
  new RuleOf(NoRestrictedExports),
  new RuleOf(NoRestrictedGlobals),
  new RuleOf<typeof NoRestrictedImports, Pinned<SideEffectImports>>(NoRestrictedImports),
  new RuleOf(NoRestrictedModules),
  new RuleOf<typeof NoRestrictedProperties, true, Pinned<NoRestrictedProperties>>(NoRestrictedProperties),
  new RuleOf<typeof NoRestrictedSyntax, Pinned<Vec<[EsNode, usize]>>>(NoRestrictedSyntax, NoRestrictedSyntax.validate),
  new RuleOf<typeof NoReturnAssign, Pinned<AncestorMemo<[Span, boolean] | null, [Span, boolean] | null | undefined>>>(NoReturnAssign),
  new RuleOf(NoReturnAwait),
  new RuleOf(NoScriptUrl),
  new RuleOf(NoSelfAssign),
  new RuleOf(NoSelfCompare),
  new RuleOf(NoSequences),
  new RuleOf(NoSetterReturn),
  new RuleOf(NoShadow),
  new RuleOf<typeof NoShadowRestrictedNames, RulesNoShadowRestrictedNamesState>(NoShadowRestrictedNames),
  new RuleOf(NoSparseArrays),
  new RuleOf<typeof NoSync, Pinned<AncestorMemo<true>>>(NoSync),
  new RuleOf<typeof NoTemplateCurlyInString, Pinned<Vec<u32>>>(NoTemplateCurlyInString),
  new RuleOf(NoTernary),
  new RuleOf<typeof NoThisBeforeSuper, Pinned<RulesNoThisBeforeSuperState>>(NoThisBeforeSuper),
  new RuleOf(NoThrowLiteral),
  new RuleOf(NoUnassignedVars),
  new RuleOf(NoUndef),
  new RuleOf(NoUndefInit),
  new RuleOf<typeof NoUndefined, Name>(NoUndefined),
  new RuleOf<typeof NoUnderscoreDangle, true, Pinned<NoUnderscoreDangle>>(NoUnderscoreDangle),
  new RuleOf(NoUnexpectedMultiline),
  new RuleOf<typeof NoUnmodifiedLoopCondition, Pinned<RulesNoUnmodifiedLoopConditionState>>(NoUnmodifiedLoopCondition),
  new RuleOf(NoUnneededTernary),
  new RuleOf<typeof NoUnreachable, Pinned<RulesNoUnreachableState>>(NoUnreachable),
  new RuleOf(NoUnreachableLoop),
  new RuleOf<typeof NoUnsafeFinally, Pinned<RulesNoUnsafeFinallyState>>(NoUnsafeFinally),
  new RuleOf(NoUnsafeNegation),
  new RuleOf<typeof NoUnsafeOptionalChaining, Pinned<AncestorMemo<Outcome>>>(NoUnsafeOptionalChaining),
  new RuleOfNullable<typeof NoUnusedExpressions, [Node, u32] | null>(NoUnusedExpressions),
  new RuleOf<typeof NoUnusedLabels, Pinned<Labels>>(NoUnusedLabels),
  new RuleOf<typeof NoUnusedPrivateClassMembers, Pinned<RulesNoUnusedPrivateClassMembersState>>(NoUnusedPrivateClassMembers),
  new RuleOf<typeof NoUnusedVars, true, Pinned<NoUnusedVars>>(NoUnusedVars),
  new RuleOf<typeof NoUseBeforeDefine, Pinned<Initializers>>(NoUseBeforeDefine),
  new RuleOf<typeof NoUselessAssignment, Pinned<RulesNoUselessAssignmentState>>(NoUselessAssignment),
  new RuleOf(NoUselessBackreference),
  new RuleOf<typeof NoUselessCall, [Name | null, Name | null]>(NoUselessCall),
  new RuleOf(NoUselessCatch),
  new RuleOf(NoUselessComputedKey),
  new RuleOf(NoUselessConcat),
  new RuleOf(NoUselessConstructor),
  new RuleOf<typeof NoUselessEscape, Pinned<Backslashes>>(NoUselessEscape),
  new RuleOf(NoUselessRename),
  new RuleOf<typeof NoUselessReturn, Pinned<RulesNoUselessReturnState>>(NoUselessReturn),
  new RuleOf<typeof NoVar, Pinned<RulesNoVarState>>(NoVar),
  new RuleOf(NoVoid),
  new RuleOf(NoWarningComments),
  new RuleOf(NoWith),
  new RuleOf<typeof ObjectShorthand, true, Pinned<ObjectShorthand>>(ObjectShorthand),
  new RuleOf<typeof OneVar, boolean, Pinned<OneVar>>(OneVar),
  new RuleOf(OperatorAssignment),
  new RuleOf<typeof PreferArrowCallback, Pinned<RulesPreferArrowCallbackState>>(PreferArrowCallback),
  new RuleOf<typeof PreferConst, Pinned<Vec<Stmt>>>(PreferConst),
  new RuleOf(PreferDestructuring),
  new RuleOf(PreferExponentiationOperator),
  new RuleOf(PreferNamedCaptureGroup),
  new RuleOf(PreferNumericLiterals),
  new RuleOf(PreferObjectHasOwn),
  new RuleOf<typeof PreferObjectSpread, boolean>(PreferObjectSpread),
  new RuleOf<typeof PreferPromiseRejectErrors, Name>(PreferPromiseRejectErrors),
  new RuleOf(PreferReflect),
  new RuleOf(PreferRegexLiterals),
  new RuleOf<typeof PreferRestParams, Pinned<RulesPreferRestParamsState>>(PreferRestParams),
  new RuleOf(PreferSpread),
  new RuleOf<typeof PreferTemplate, Pinned<AncestorMemo<true>>>(PreferTemplate),
  new RuleOf<typeof PreserveCaughtError, Pinned<AncestorMemo<Stmt | null, Stmt | null | undefined>>>(PreserveCaughtError),
  new RuleOf(Radix),
  new RuleOf<typeof RequireAtomicUpdates, Pinned<RulesRequireAtomicUpdatesState>>(RequireAtomicUpdates),
  new RuleOf<typeof RequireAwait, Pinned<RulesRequireAwaitState>>(RequireAwait),
  new RuleOf(RequireUnicodeRegexp),
  new RuleOf(RequireYield),
  new RuleOf<typeof SortImports, [Previous | null, u32]>(SortImports),
  new RuleOf<typeof SortKeys, Pinned<IdMap<Expr, [Span, Pinned<Buf>] | null>>>(SortKeys),
  new RuleOf(SortVars),
  new RuleOf<typeof Strict, RulesStrictState>(Strict),
  new RuleOf(SymbolDescription),
  new RuleOf(UnicodeBom),
  new RuleOf(UseIsnan),
  new RuleOf(ValidTypeof),
  new RuleOf<typeof VarsOnTop, Pinned<AncestorMemo<true>>>(VarsOnTop),
  new RuleOf(Yoda),
];

// From src/lint/eslint/lib.rs:
// ESLint's rules. Each is a port of the rule of the same name in https://github.com/eslint/eslint (Copyright OpenJS
// Foundation and other contributors, MIT License), with the same options, messages and report locations.
