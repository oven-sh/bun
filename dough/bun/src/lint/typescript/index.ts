"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { Vec } from "../../../rust/vec.ts";
import type { OfBytes4, OfSemanticScopeAndNameName } from "../../common/manuals.ts";
import type { Expr } from "../ast/expr.ts";
import type { Name } from "../ast/name.ts";
import type { Stmt } from "../ast/stmt.ts";
import type { Node, OfAstNodeNode } from "../ast/walk.ts";
import type { State as RulesClassMethodsUseThisState } from "../eslint/rules/class-methods-use-this.ts";
import type { Seen } from "../eslint/rules/no-dupe-class-members.ts";
import type { Known as RulesNoInvalidThisKnown } from "../eslint/rules/no-invalid-this.ts";
import type { Known as RulesNoLoopFuncKnown } from "../eslint/rules/no-loop-func.ts";
import type { SideEffectImports } from "../eslint/rules/no-restricted-imports.ts";
import type { State as RulesRequireAwaitState } from "../eslint/rules/require-await.ts";
import type { RuleEntry } from "../runner.ts";
import { RuleOf, RuleOfNullable } from "../../model/lint/runner.ts";
import type { Scope, SemanticSymbol } from "../semantic/index.ts";
import type { Span } from "../span.ts";
import type { IdMap } from "../types/id-set.ts";
import type { Type } from "../types/ty.ts";
import { AdjacentOverloadSignatures } from "./rules/adjacent-overload-signatures.ts";
import { ArrayType } from "./rules/array-type.ts";
import { AwaitThenable } from "./rules/await-thenable.ts";
import { BanTsComment } from "./rules/ban-ts-comment.ts";
import { BanTslintComment } from "./rules/ban-tslint-comment.ts";
import { ClassLiteralPropertyStyle, type State as RulesClassLiteralPropertyStyleState } from "./rules/class-literal-property-style.ts";
import { ClassMethodsUseThis } from "./rules/class-methods-use-this.ts";
import { ConsistentGenericConstructors } from "./rules/consistent-generic-constructors.ts";
import { ConsistentIndexedObjectStyle } from "./rules/consistent-indexed-object-style.ts";
import { ConsistentReturn } from "./rules/consistent-return.ts";
import { ConsistentTypeAssertions } from "./rules/consistent-type-assertions.ts";
import { ConsistentTypeDefinitions } from "./rules/consistent-type-definitions.ts";
import { ConsistentTypeExports } from "./rules/consistent-type-exports.ts";
import { ConsistentTypeImports, type State as RulesConsistentTypeImportsState } from "./rules/consistent-type-imports.ts";
import { DefaultParamLast } from "./rules/default-param-last.ts";
import { DotNotation } from "./rules/dot-notation.ts";
import { ExplicitFunctionReturnType } from "./rules/explicit-function-return-type.ts";
import { ExplicitMemberAccessibility } from "./rules/explicit-member-accessibility.ts";
import { ExplicitModuleBoundaryTypes } from "./rules/explicit-module-boundary-types.ts";
import { InitDeclarations } from "./rules/init-declarations.ts";
import { MaxParams } from "./rules/max-params.ts";
import { MemberOrdering } from "./rules/member-ordering.ts";
import { MethodSignatureStyle } from "./rules/method-signature-style.ts";
import { NamingConvention } from "./rules/naming-convention.ts";
import { NoArrayConstructor } from "./rules/no-array-constructor.ts";
import { NoArrayDelete } from "./rules/no-array-delete.ts";
import { type Certainties, NoBaseToString } from "./rules/no-base-to-string.ts";
import { NoConfusingNonNullAssertion } from "./rules/no-confusing-non-null-assertion.ts";
import { NoConfusingVoidExpression } from "./rules/no-confusing-void-expression.ts";
import { type Deprecations, NoDeprecated } from "./rules/no-deprecated.ts";
import { NoDupeClassMembers } from "./rules/no-dupe-class-members.ts";
import { NoDuplicateEnumValues } from "./rules/no-duplicate-enum-values.ts";
import { NoDuplicateTypeConstituents } from "./rules/no-duplicate-type-constituents.ts";
import { NoDynamicDelete } from "./rules/no-dynamic-delete.ts";
import { NoEmptyFunction } from "./rules/no-empty-function.ts";
import { NoEmptyInterface } from "./rules/no-empty-interface.ts";
import { NoEmptyObjectType } from "./rules/no-empty-object-type.ts";
import { NoExplicitAny } from "./rules/no-explicit-any.ts";
import { NoExtraNonNullAssertion } from "./rules/no-extra-non-null-assertion.ts";
import { NoExtraneousClass } from "./rules/no-extraneous-class.ts";
import { NoFloatingPromises, type State as RulesNoFloatingPromisesState } from "./rules/no-floating-promises.ts";
import { NoForInArray } from "./rules/no-for-in-array.ts";
import { NoGeneratedEmptyObjectType } from "./rules/no-generated-empty-object-type.ts";
import { NoImpliedEval } from "./rules/no-implied-eval.ts";
import { NoImportTypeSideEffects } from "./rules/no-import-type-side-effects.ts";
import { NoInferrableTypes } from "./rules/no-inferrable-types.ts";
import { NoInvalidThis } from "./rules/no-invalid-this.ts";
import { NoInvalidVoidType } from "./rules/no-invalid-void-type.ts";
import { NoLoopFunc } from "./rules/no-loop-func.ts";
import { NoLossOfPrecision } from "./rules/no-loss-of-precision.ts";
import { NoMagicNumbers } from "./rules/no-magic-numbers.ts";
import { NoMeaninglessVoidOperator } from "./rules/no-meaningless-void-operator.ts";
import { NoMisusedNew } from "./rules/no-misused-new.ts";
import { NoMisusedPromises, type State as RulesNoMisusedPromisesState } from "./rules/no-misused-promises.ts";
import { NoMisusedSpread, type State as RulesNoMisusedSpreadState } from "./rules/no-misused-spread.ts";
import { type AllowedType, NoMixedEnums } from "./rules/no-mixed-enums.ts";
import { NoNamespace } from "./rules/no-namespace.ts";
import {
  NoNonNullAssertedNullishCoalescing,
  type State as RulesNoNonNullAssertedNullishCoalescingState,
} from "./rules/no-non-null-asserted-nullish-coalescing.ts";
import { NoNonNullAssertedOptionalChain } from "./rules/no-non-null-asserted-optional-chain.ts";
import { NoNonNullAssertion } from "./rules/no-non-null-assertion.ts";
import { NoRedeclare } from "./rules/no-redeclare.ts";
import { NoRedundantTypeConstituents } from "./rules/no-redundant-type-constituents.ts";
import { NoRequireImports } from "./rules/no-require-imports.ts";
import { NoRestrictedImports } from "./rules/no-restricted-imports.ts";
import { NoRestrictedTypes } from "./rules/no-restricted-types.ts";
import { NoShadow } from "./rules/no-shadow.ts";
import { NoThisAlias } from "./rules/no-this-alias.ts";
import { NoTypeAlias } from "./rules/no-type-alias.ts";
import { NoUnnecessaryBooleanLiteralCompare } from "./rules/no-unnecessary-boolean-literal-compare.ts";
import { NoUnnecessaryCondition, type State as RulesNoUnnecessaryConditionState } from "./rules/no-unnecessary-condition.ts";
import {
  NoUnnecessaryParameterPropertyAssignment,
  type State as RulesNoUnnecessaryParameterPropertyAssignmentState,
} from "./rules/no-unnecessary-parameter-property-assignment.ts";
import { NoUnnecessaryQualifier } from "./rules/no-unnecessary-qualifier.ts";
import { NoUnnecessaryTemplateExpression } from "./rules/no-unnecessary-template-expression.ts";
import { NoUnnecessaryTypeArguments } from "./rules/no-unnecessary-type-arguments.ts";
import { NoUnnecessaryTypeAssertion } from "./rules/no-unnecessary-type-assertion.ts";
import { NoUnnecessaryTypeConstraint } from "./rules/no-unnecessary-type-constraint.ts";
import { NoUnnecessaryTypeConversion } from "./rules/no-unnecessary-type-conversion.ts";
import {
  NoUnnecessaryTypeParameters,
  type State as RulesNoUnnecessaryTypeParametersState,
} from "./rules/no-unnecessary-type-parameters.ts";
import { NoUnsafeArgument } from "./rules/no-unsafe-argument.ts";
import { type Assignment, NoUnsafeAssignment } from "./rules/no-unsafe-assignment.ts";
import { NoUnsafeCall } from "./rules/no-unsafe-call.ts";
import { NoUnsafeDeclarationMerging } from "./rules/no-unsafe-declaration-merging.ts";
import { NoUnsafeEnumAssignment, type State as RulesNoUnsafeEnumAssignmentState } from "./rules/no-unsafe-enum-assignment.ts";
import { NoUnsafeEnumComparison } from "./rules/no-unsafe-enum-comparison.ts";
import { NoUnsafeFunctionType } from "./rules/no-unsafe-function-type.ts";
import { NoUnsafeMemberAccess } from "./rules/no-unsafe-member-access.ts";
import { NoUnsafeReturn } from "./rules/no-unsafe-return.ts";
import { NoUnsafeTypeAssertion } from "./rules/no-unsafe-type-assertion.ts";
import { NoUnsafeUnaryMinus } from "./rules/no-unsafe-unary-minus.ts";
import { NoUnusedExpressions } from "./rules/no-unused-expressions.ts";
import { NoUnusedPrivateClassMembers } from "./rules/no-unused-private-class-members.ts";
import { NoUnusedVars, type State as RulesNoUnusedVarsState } from "./rules/no-unused-vars.ts";
import { NoUseBeforeDefine, type State as RulesNoUseBeforeDefineState } from "./rules/no-use-before-define.ts";
import { NoUselessConstructor } from "./rules/no-useless-constructor.ts";
import { NoUselessDefaultAssignment } from "./rules/no-useless-default-assignment.ts";
import { NoUselessEmptyExport } from "./rules/no-useless-empty-export.ts";
import { NoVarRequires } from "./rules/no-var-requires.ts";
import { NoWrapperObjectTypes } from "./rules/no-wrapper-object-types.ts";
import { NonNullableTypeAssertionStyle } from "./rules/non-nullable-type-assertion-style.ts";
import { OnlyThrowError } from "./rules/only-throw-error.ts";
import { ParameterProperties } from "./rules/parameter-properties.ts";
import { PreferAsConst } from "./rules/prefer-as-const.ts";
import { PreferDestructuring } from "./rules/prefer-destructuring.ts";
import { PreferEnumInitializers } from "./rules/prefer-enum-initializers.ts";
import { PreferFind } from "./rules/prefer-find.ts";
import { PreferForOf } from "./rules/prefer-for-of.ts";
import { PreferFunctionType } from "./rules/prefer-function-type.ts";
import { PreferIncludes } from "./rules/prefer-includes.ts";
import { PreferLiteralEnumMember } from "./rules/prefer-literal-enum-member.ts";
import { PreferNamespaceKeyword } from "./rules/prefer-namespace-keyword.ts";
import { PreferNullishCoalescing, type Walks } from "./rules/prefer-nullish-coalescing.ts";
import { type Comparer, PreferOptionalChain } from "./rules/prefer-optional-chain.ts";
import { PreferPromiseRejectErrors } from "./rules/prefer-promise-reject-errors.ts";
import { type ClassScopes, PreferReadonly } from "./rules/prefer-readonly.ts";
import { PreferReadonlyParameterTypes } from "./rules/prefer-readonly-parameter-types.ts";
import { PreferReduceTypeParameter } from "./rules/prefer-reduce-type-parameter.ts";
import { PreferRegexpExec } from "./rules/prefer-regexp-exec.ts";
import { PreferReturnThisType } from "./rules/prefer-return-this-type.ts";
import { PreferStringStartsEndsWith } from "./rules/prefer-string-starts-ends-with.ts";
import { PreferTsExpectError } from "./rules/prefer-ts-expect-error.ts";
import { PromiseFunctionAsync } from "./rules/promise-function-async.ts";
import { RelatedGetterSetterPairs } from "./rules/related-getter-setter-pairs.ts";
import { RequireArraySortCompare } from "./rules/require-array-sort-compare.ts";
import { RequireAwait } from "./rules/require-await.ts";
import { RestrictPlusOperands } from "./rules/restrict-plus-operands.ts";
import { RestrictTemplateExpressions } from "./rules/restrict-template-expressions.ts";
import { ReturnAwait } from "./rules/return-await.ts";
import { SortTypeConstituents } from "./rules/sort-type-constituents.ts";
import { StrictBooleanExpressions } from "./rules/strict-boolean-expressions.ts";
import { StrictVoidReturn } from "./rules/strict-void-return.ts";
import { SwitchExhaustivenessCheck } from "./rules/switch-exhaustiveness-check.ts";
import { type Directive, TripleSlashReference } from "./rules/triple-slash-reference.ts";
import { Typedef } from "./rules/typedef.ts";
import { type State as RulesUnboundMethodState, UnboundMethod } from "./rules/unbound-method.ts";
import { UnifiedSignatures } from "./rules/unified-signatures.ts";
import { UseUnknownInCatchCallbackVariable } from "./rules/use-unknown-in-catch-callback-variable.ts";
import type { AncestorMemo } from "../utils/ancestor-memo.ts";
import type { VariableAnalysis } from "../utils/ts-scope/collect-unused-variables.ts";
import type { HashMap } from "../../model/std/collections/hash/map.ts";
import type { HashSet } from "../../model/std/collections/hash/set.ts";

/** Sorted by name. */
export const RULES: Lasting<RuleEntry[]> = [
  new RuleOf(AdjacentOverloadSignatures),
  new RuleOf(ArrayType),
  new RuleOf(AwaitThenable),
  new RuleOf<typeof BanTsComment, true, Pinned<BanTsComment>>(BanTsComment),
  new RuleOf(BanTslintComment),
  new RuleOf<typeof ClassLiteralPropertyStyle, Pinned<RulesClassLiteralPropertyStyleState>>(ClassLiteralPropertyStyle),
  new RuleOf<typeof ClassMethodsUseThis, Pinned<RulesClassMethodsUseThisState>>(ClassMethodsUseThis),
  new RuleOf<typeof ConsistentGenericConstructors, Pinned<HashMap<[Scope, Name], boolean, typeof OfSemanticScopeAndNameName>>>(
    ConsistentGenericConstructors,
  ),
  new RuleOf(ConsistentIndexedObjectStyle),
  new RuleOf(ConsistentReturn),
  new RuleOf(ConsistentTypeAssertions),
  new RuleOf(ConsistentTypeDefinitions),
  new RuleOf(ConsistentTypeExports),
  new RuleOf<typeof ConsistentTypeImports, Pinned<RulesConsistentTypeImportsState>>(ConsistentTypeImports),
  new RuleOf(DefaultParamLast),
  new RuleOf<typeof DotNotation, boolean>(DotNotation),
  new RuleOf<typeof ExplicitFunctionReturnType, Pinned<AncestorMemo<boolean>>>(ExplicitFunctionReturnType),
  new RuleOf(ExplicitMemberAccessibility),
  new RuleOf<typeof ExplicitModuleBoundaryTypes, Pinned<Vec<Stmt>>>(ExplicitModuleBoundaryTypes),
  new RuleOf(InitDeclarations),
  new RuleOf(MaxParams),
  new RuleOf<typeof MemberOrdering, true, Pinned<MemberOrdering>>(MemberOrdering),
  new RuleOf(MethodSignatureStyle),
  new RuleOfNullable<typeof NamingConvention, Pinned<VariableAnalysis> | null, Pinned<NamingConvention>>(NamingConvention),
  new RuleOf(NoArrayConstructor),
  new RuleOf(NoArrayDelete),
  new RuleOf<typeof NoBaseToString, Pinned<Certainties>>(NoBaseToString),
  new RuleOf(NoConfusingNonNullAssertion),
  new RuleOf(NoConfusingVoidExpression),
  new RuleOf<typeof NoDeprecated, Pinned<Deprecations>>(NoDeprecated),
  new RuleOf<typeof NoDupeClassMembers, Pinned<Seen>>(NoDupeClassMembers),
  new RuleOf(NoDuplicateEnumValues),
  new RuleOf(NoDuplicateTypeConstituents),
  new RuleOf(NoDynamicDelete),
  new RuleOf(NoEmptyFunction),
  new RuleOf<typeof NoEmptyInterface, Pinned<IdMap<SemanticSymbol, boolean>>>(NoEmptyInterface),
  new RuleOf(NoEmptyObjectType),
  new RuleOf(NoExplicitAny),
  new RuleOf(NoExtraNonNullAssertion),
  new RuleOf(NoExtraneousClass),
  new RuleOf<typeof NoFloatingPromises, Pinned<RulesNoFloatingPromisesState>>(NoFloatingPromises),
  new RuleOf(NoForInArray),
  new RuleOf(NoGeneratedEmptyObjectType),
  new RuleOf<typeof NoImpliedEval, Pinned<HashMap<[Scope, Name], boolean, typeof OfSemanticScopeAndNameName>>>(NoImpliedEval),
  new RuleOf(NoImportTypeSideEffects),
  new RuleOf(NoInferrableTypes),
  new RuleOf<typeof NoInvalidThis, Pinned<RulesNoInvalidThisKnown>>(NoInvalidThis),
  new RuleOf<typeof NoInvalidVoidType, Pinned<AncestorMemo<Node>>>(NoInvalidVoidType),
  new RuleOf<typeof NoLoopFunc, Pinned<RulesNoLoopFuncKnown>>(NoLoopFunc),
  new RuleOf(NoLossOfPrecision),
  new RuleOf(NoMagicNumbers),
  new RuleOf(NoMeaninglessVoidOperator),
  new RuleOf(NoMisusedNew),
  new RuleOf<typeof NoMisusedPromises, Pinned<RulesNoMisusedPromisesState>, Pinned<NoMisusedPromises>>(NoMisusedPromises),
  new RuleOf<typeof NoMisusedSpread, Pinned<RulesNoMisusedSpreadState>>(NoMisusedSpread),
  new RuleOf<typeof NoMixedEnums, Pinned<IdMap<SemanticSymbol, AllowedType | null>>>(NoMixedEnums),
  new RuleOf(NoNamespace),
  new RuleOf<typeof NoNonNullAssertedNullishCoalescing, Pinned<RulesNoNonNullAssertedNullishCoalescingState>>(
    NoNonNullAssertedNullishCoalescing,
  ),
  new RuleOf(NoNonNullAssertedOptionalChain),
  new RuleOf(NoNonNullAssertion),
  new RuleOf<typeof NoRedeclare, boolean>(NoRedeclare),
  new RuleOf(NoRedundantTypeConstituents),
  new RuleOf(NoRequireImports),
  new RuleOf<typeof NoRestrictedImports, Pinned<SideEffectImports>>(NoRestrictedImports),
  new RuleOf(NoRestrictedTypes),
  new RuleOf(NoShadow),
  new RuleOf(NoThisAlias),
  new RuleOf(NoTypeAlias),
  new RuleOf(NoUnnecessaryBooleanLiteralCompare),
  new RuleOf<typeof NoUnnecessaryCondition, RulesNoUnnecessaryConditionState>(NoUnnecessaryCondition),
  new RuleOf<typeof NoUnnecessaryParameterPropertyAssignment, RulesNoUnnecessaryParameterPropertyAssignmentState>(
    NoUnnecessaryParameterPropertyAssignment,
  ),
  new RuleOf<typeof NoUnnecessaryQualifier, Pinned<Vec<Span>>>(NoUnnecessaryQualifier),
  new RuleOf(NoUnnecessaryTemplateExpression),
  new RuleOf(NoUnnecessaryTypeArguments),
  new RuleOf(NoUnnecessaryTypeAssertion),
  new RuleOf(NoUnnecessaryTypeConstraint),
  new RuleOf(NoUnnecessaryTypeConversion),
  new RuleOf<typeof NoUnnecessaryTypeParameters, Pinned<RulesNoUnnecessaryTypeParametersState>>(NoUnnecessaryTypeParameters),
  new RuleOf(NoUnsafeArgument),
  new RuleOf<typeof NoUnsafeAssignment, Pinned<Vec<[Span, Assignment]>>>(NoUnsafeAssignment),
  new RuleOf(NoUnsafeCall),
  new RuleOf(NoUnsafeDeclarationMerging),
  new RuleOf<typeof NoUnsafeEnumAssignment, Pinned<RulesNoUnsafeEnumAssignmentState>>(NoUnsafeEnumAssignment),
  new RuleOf(NoUnsafeEnumComparison),
  new RuleOf<typeof NoUnsafeFunctionType, Pinned<HashMap<[Scope, Name], boolean, typeof OfSemanticScopeAndNameName>>>(NoUnsafeFunctionType),
  new RuleOf(NoUnsafeMemberAccess),
  new RuleOf(NoUnsafeReturn),
  new RuleOf(NoUnsafeTypeAssertion),
  new RuleOf(NoUnsafeUnaryMinus),
  new RuleOfNullable<typeof NoUnusedExpressions, [Node, u32] | null>(NoUnusedExpressions),
  new RuleOf(NoUnusedPrivateClassMembers),
  new RuleOf<typeof NoUnusedVars, RulesNoUnusedVarsState>(NoUnusedVars),
  new RuleOf<typeof NoUseBeforeDefine, Pinned<RulesNoUseBeforeDefineState>>(NoUseBeforeDefine),
  new RuleOf(NoUselessConstructor),
  new RuleOf<typeof NoUselessDefaultAssignment, Pinned<IdMap<Expr, Pinned<HashSet<Bytes, typeof OfBytes4>>>>>(NoUselessDefaultAssignment),
  new RuleOfNullable<typeof NoUselessEmptyExport, boolean | null>(NoUselessEmptyExport),
  new RuleOf(NoVarRequires),
  new RuleOf<typeof NoWrapperObjectTypes, Pinned<HashMap<[Scope, Name], boolean, typeof OfSemanticScopeAndNameName>>>(NoWrapperObjectTypes),
  new RuleOf(NonNullableTypeAssertionStyle),
  new RuleOf(OnlyThrowError),
  new RuleOf(ParameterProperties),
  new RuleOf(PreferAsConst),
  new RuleOf(PreferDestructuring),
  new RuleOf(PreferEnumInitializers),
  new RuleOf(PreferFind),
  new RuleOf(PreferForOf),
  new RuleOf(PreferFunctionType),
  new RuleOf(PreferIncludes),
  new RuleOf(PreferLiteralEnumMember),
  new RuleOf(PreferNamespaceKeyword),
  new RuleOf<typeof PreferNullishCoalescing, Pinned<Walks>>(PreferNullishCoalescing),
  new RuleOf<typeof PreferOptionalChain, Comparer>(PreferOptionalChain),
  new RuleOf(PreferPromiseRejectErrors),
  new RuleOf<typeof PreferReadonly, Pinned<ClassScopes>>(PreferReadonly),
  new RuleOf<typeof PreferReadonlyParameterTypes, Pinned<IdMap<Type, boolean>>>(PreferReadonlyParameterTypes),
  new RuleOf(PreferReduceTypeParameter),
  new RuleOf<typeof PreferRegexpExec, Pinned<IdMap<SemanticSymbol, boolean>>>(PreferRegexpExec),
  new RuleOf(PreferReturnThisType),
  new RuleOf(PreferStringStartsEndsWith),
  new RuleOf(PreferTsExpectError),
  new RuleOf(PromiseFunctionAsync),
  new RuleOf(RelatedGetterSetterPairs),
  new RuleOf(RequireArraySortCompare),
  new RuleOf<typeof RequireAwait, Pinned<RulesRequireAwaitState>>(RequireAwait),
  new RuleOf(RestrictPlusOperands),
  new RuleOf<typeof RestrictTemplateExpressions, Pinned<IdMap<Type, boolean>>>(RestrictTemplateExpressions),
  new RuleOfNullable<typeof ReturnAwait, Pinned<HashMap<Node, u32, typeof OfAstNodeNode>> | null>(ReturnAwait),
  new RuleOf<typeof SortTypeConstituents, true, Pinned<SortTypeConstituents>>(SortTypeConstituents),
  new RuleOf<typeof StrictBooleanExpressions, true, Pinned<StrictBooleanExpressions>>(StrictBooleanExpressions),
  new RuleOf(StrictVoidReturn),
  new RuleOf(SwitchExhaustivenessCheck),
  new RuleOf<typeof TripleSlashReference, Pinned<Vec<Directive>>>(TripleSlashReference),
  new RuleOf(Typedef),
  new RuleOf<typeof UnboundMethod, RulesUnboundMethodState>(UnboundMethod),
  new RuleOf(UnifiedSignatures),
  new RuleOf(UseUnknownInCatchCallbackVariable),
];

// From src/lint/typescript/lib.rs:
// typescript-eslint's rules. Each is a port of the rule with the same name in
// https://github.com/typescript-eslint/typescript-eslint (Copyright typescript-eslint and other contributors, MIT
// License), with the same options, the same messages and the same report locations.
