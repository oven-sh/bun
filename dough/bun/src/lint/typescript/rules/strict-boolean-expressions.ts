"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, isText } from "../../../../rust/bytes.ts";
import { isSomeAnd, unreachable } from "../../../../rust/core.ts";
import { Pulled, Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { FnBodyKind, type Func, Param } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Iter } from "../../ast/index.ts";
import { type Stmt, StmtKindTag, StmtTag, getTestOfStmtKind, getTestOfStmtKind_2 } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx, Report } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerInsertBefore } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On, newNodeTags, nodeTagsExprs } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { type TokensToken, tokensAfter, tokensIn } from "../../tokens/index.ts";
import { IdSet } from "../../types/id-set.ts";
import { typesCompilerOptions } from "../../types/index.ts";
import {
  CompilerOption,
  isStrictCompilerOptionEnabled,
  isTrueLiteralType,
  isTypeParameter,
  unionConstituents,
} from "../../types/tsutils.ts";
import type { Type, TypeIter } from "../../types/ty.ts";
import { findTruthinessAssertedArgument } from "../../types/utils/assertion-function-utils.ts";
import { getConstraintOfTypeParameter } from "../../types/utils/get-constraint-info.ts";
import { getConstrainedTypeAtLocation } from "../../types/utils/index.ts";
import { isArrayMethodCallWithPredicate } from "../../types/utils/is-array-method-call-with-predicate.ts";
import { isTypeArrayTypeOrUnionOfArrayTypes } from "../../types/utils/predicates.ts";
import { isLogicalExpression } from "../../utils/ast-utils.ts";
import { estreeSpan } from "../../utils/estree-compat.ts";
import { isParenlessArrowFunction } from "../../utils/ts-utils/misc.ts";
import { reportAtLineZero } from "../../utils/ts-utils/nodes.ts";
import { WrappingFixerParams, getWrappingFixer } from "../../utils/ts-utils/wrapping-fixer.ts";
import {
  TYPE_FLAGS_ANY,
  TYPE_FLAGS_BIG_INT_LIKE,
  TYPE_FLAGS_BOOLEAN,
  TYPE_FLAGS_BOOLEAN_LIKE,
  TYPE_FLAGS_BOOLEAN_LITERAL,
  TYPE_FLAGS_ENUM_LIKE,
  TYPE_FLAGS_ES_SYMBOL_LIKE,
  TYPE_FLAGS_INTERSECTION,
  TYPE_FLAGS_NEVER,
  TYPE_FLAGS_NON_PRIMITIVE,
  TYPE_FLAGS_NULL,
  TYPE_FLAGS_NUMBER_LIKE,
  TYPE_FLAGS_NUMBER_LITERAL,
  TYPE_FLAGS_OBJECT,
  TYPE_FLAGS_STRING_LIKE,
  TYPE_FLAGS_STRING_LITERAL,
  TYPE_FLAGS_TYPE_PARAMETER,
  TYPE_FLAGS_UNDEFINED,
  TYPE_FLAGS_UNKNOWN,
  TYPE_FLAGS_VOID_LIKE,
} from "../../../sema/check/services/vocabulary.ts";
import { BinOp, ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** A call of `getWrappingFixer` whose `wrap` is `` code => `${before}${code}${after}` ``. */
class Suggestion implements Value {
  constructor(
    readonly message: Message,
    /** `node: node.parent, innerNode: node`, which also replaces the `!` around the node. */
    readonly replacesNegation: boolean,
    readonly before: string,
    readonly after: string,
  ) {}
}

const CONDITION_FIX_COMPARE_NULLISH: Message = Message.new(
  "conditionFixCompareNullish",
  "Change condition to check for null/undefined (`value != null`)",
);

const COMPARE_NULLISH: Suggestion = wrapInPlaceOfNegation(CONDITION_FIX_COMPARE_NULLISH, "", " == null");

const CONDITION_FIX_DEFAULT_ZERO: Message = Message.new(
  "conditionFixDefaultZero",
  "Explicitly treat nullish value the same as 0 (`value ?? 0`)",
);

const DEFAULT_ZERO: Suggestion = wrap(CONDITION_FIX_DEFAULT_ZERO, "", " ?? 0");

const CONDITION_FIX_CAST_BOOLEAN: Message = Message.new(
  "conditionFixCastBoolean",
  "Explicitly convert value to a boolean (`Boolean(value)`)",
);

const CAST_BOOLEAN_NEGATED: Suggestion = wrapInPlaceOfNegation(CONDITION_FIX_CAST_BOOLEAN, "!Boolean(", ")");

const SUGGESTIONS_NULLABLE_NUMBER_NEGATED_TABLE: Lasting<Suggestion[]> = [COMPARE_NULLISH, DEFAULT_ZERO, CAST_BOOLEAN_NEGATED];

const COMPARE_NOT_NULLISH: Suggestion = wrap(CONDITION_FIX_COMPARE_NULLISH, "", " != null");

const CAST_BOOLEAN: Suggestion = wrap(CONDITION_FIX_CAST_BOOLEAN, "Boolean(", ")");

const SUGGESTIONS_NULLABLE_NUMBER_TABLE: Lasting<Suggestion[]> = [COMPARE_NOT_NULLISH, DEFAULT_ZERO, CAST_BOOLEAN];

const CONDITION_FIX_DEFAULT_EMPTY_STRING: Message = Message.new(
  "conditionFixDefaultEmptyString",
  'Explicitly treat nullish value the same as an empty string (`value ?? ""`)',
);

const DEFAULT_EMPTY_STRING: Suggestion = wrap(CONDITION_FIX_DEFAULT_EMPTY_STRING, "", ' ?? ""');

const SUGGESTIONS_NULLABLE_STRING_NEGATED_TABLE: Lasting<Suggestion[]> = [COMPARE_NULLISH, DEFAULT_EMPTY_STRING, CAST_BOOLEAN_NEGATED];

const SUGGESTIONS_NULLABLE_STRING_TABLE: Lasting<Suggestion[]> = [COMPARE_NOT_NULLISH, DEFAULT_EMPTY_STRING, CAST_BOOLEAN];

/** Disallow certain types in boolean expressions. */
export class StrictBooleanExpressions implements Value {
  constructor(
    public allowAny: boolean,
    readonly allowNullableBoolean: boolean,
    readonly allowNullableEnum: boolean,
    readonly allowNullableNumber: boolean,
    readonly allowNullableObject: boolean,
    readonly allowNullableString: boolean,
    readonly allowNumber: boolean,
    readonly allowRuleToRunWithoutStrictNullChecks: boolean,
    readonly allowString: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("strict-boolean-expressions", Kind.Suggestion).getHasSuggestions().getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return CONDITIONS.finish();
  }

  determineReportType(this: Pinned<StrictBooleanExpressions>, types: u16): ConditionError | null {
    // `boolean` and `never` are always okay.
    if (types === BOOLEAN || types === TRUTHY_BOOLEAN || types === NEVER) return null;
    // The condition is always false.
    if (types === NULLISH) return ConditionError.Nullish;
    // Known edge case: `true` and nullish values are always valid boolean expressions.
    if (types === (NULLISH | TRUTHY_BOOLEAN)) return null;
    if (types === (NULLISH | BOOLEAN)) return !this.allowNullableBoolean ? ConditionError.NullableBoolean : null;
    // Known edge case: truthy primitives and nullish values are always valid boolean expressions.
    if ((this.allowNumber && types === (NULLISH | TRUTHY_NUMBER)) || (this.allowString && types === (NULLISH | TRUTHY_STRING))) return null;
    if (types === STRING || types === TRUTHY_STRING) return !this.allowString ? ConditionError.String : null;
    if (types === (NULLISH | STRING)) return !this.allowNullableString ? ConditionError.NullableString : null;
    if (types === NUMBER || types === TRUTHY_NUMBER) return !this.allowNumber ? ConditionError.Number : null;
    if (types === (NULLISH | NUMBER)) return !this.allowNullableNumber ? ConditionError.NullableNumber : null;
    if (types === OBJECT) return ConditionError.Object;
    if (types === (NULLISH | OBJECT)) return !this.allowNullableObject ? ConditionError.NullableObject : null;
    // mixed enums
    if (
      types === (NULLISH | NUMBER | ENUM) ||
      types === (NULLISH | STRING | ENUM) ||
      types === (NULLISH | TRUTHY_NUMBER | ENUM) ||
      types === (NULLISH | TRUTHY_STRING | ENUM) ||
      types === (NULLISH | TRUTHY_NUMBER | TRUTHY_STRING | ENUM) ||
      types === (NULLISH | TRUTHY_NUMBER | STRING | ENUM) ||
      types === (NULLISH | TRUTHY_STRING | NUMBER | ENUM) ||
      types === (NULLISH | NUMBER | STRING | ENUM)
    )
      return !this.allowNullableEnum ? ConditionError.NullableEnum : null;
    if (types === ANY) return !this.allowAny ? ConditionError.Any : null;
    return ConditionError.Other;
  }

  /** tsgolint's `checkCondition`. */
  checkCondition(this: Pinned<StrictBooleanExpressions>, types: Lasting<Type[]>): ConditionError | null {
    const info = analyzeTypeParts(types);
    const variant = info.variant;
    arm3: {
      arm2: {
        switch (variant) {
          case TypeVariant.Any:
          case TypeVariant.Unknown:
          case TypeVariant.Generic:
            return !this.allowAny ? ConditionError.Any : null;
          case TypeVariant.Never:
            return null;
          case TypeVariant.Nullish:
            return ConditionError.Nullish;
          case TypeVariant.String:
            if (this.allowString && info.isTruthy) return null;
            if (info.isNullable && info.isEnum) break;
            if (info.isNullable) return !this.allowNullableString ? ConditionError.NullableString : null;
            return !this.allowString ? ConditionError.String : null;
          case TypeVariant.Number:
            if (this.allowNumber && info.isTruthy) return null;
            if (info.isNullable && info.isEnum) break;
            if (info.isNullable) break arm2;
            break arm3;
          case TypeVariant.Boolean:
            if (info.isTruthy) return null;
            if (info.isNullable) return !this.allowNullableBoolean ? ConditionError.NullableBoolean : null;
            // Known edge case: truthy primitives and nullish values are always valid boolean expressions.
            return null;
          case TypeVariant.BigInt:
            if (info.isNullable) break arm2;
            break arm3;
          case TypeVariant.Object:
            if (info.isNullable) return !this.allowNullableObject ? ConditionError.NullableObject : null;
            // An enum mixed with other types is only reported if it can be nullish.
            return ConditionError.Object;
          default:
            if (!info.isEnum) return ConditionError.Other;
            if (info.isNullable) return !this.allowNullableEnum ? ConditionError.NullableEnum : null;
            return null;
        }
        return !this.allowNullableEnum ? ConditionError.NullableEnum : null;
      }
      return !this.allowNullableNumber ? ConditionError.NullableNumber : null;
    }
    return !this.allowNumber ? ConditionError.Number : null;
  }

  /** tsgolint's `checkCondition`. */
  checkConditionTypeIter(this: Pinned<StrictBooleanExpressions>, types: Pinned<TypeIter>): ConditionError | null {
    const info = analyzeTypeParts_TypeIter(types);
    const variant = info.variant;
    arm3: {
      arm2: {
        switch (variant) {
          case TypeVariant.Any:
          case TypeVariant.Unknown:
          case TypeVariant.Generic:
            return !this.allowAny ? ConditionError.Any : null;
          case TypeVariant.Never:
            return null;
          case TypeVariant.Nullish:
            return ConditionError.Nullish;
          case TypeVariant.String:
            if (this.allowString && info.isTruthy) return null;
            if (info.isNullable && info.isEnum) break;
            if (info.isNullable) return !this.allowNullableString ? ConditionError.NullableString : null;
            return !this.allowString ? ConditionError.String : null;
          case TypeVariant.Number:
            if (this.allowNumber && info.isTruthy) return null;
            if (info.isNullable && info.isEnum) break;
            if (info.isNullable) break arm2;
            break arm3;
          case TypeVariant.Boolean:
            if (info.isTruthy) return null;
            if (info.isNullable) return !this.allowNullableBoolean ? ConditionError.NullableBoolean : null;
            // Known edge case: truthy primitives and nullish values are always valid boolean expressions.
            return null;
          case TypeVariant.BigInt:
            if (info.isNullable) break arm2;
            break arm3;
          case TypeVariant.Object:
            if (info.isNullable) return !this.allowNullableObject ? ConditionError.NullableObject : null;
            // An enum mixed with other types is only reported if it can be nullish.
            return ConditionError.Object;
          default:
            if (!info.isEnum) return ConditionError.Other;
            if (info.isNullable) return !this.allowNullableEnum ? ConditionError.NullableEnum : null;
            return null;
        }
        return !this.allowNullableEnum ? ConditionError.NullableEnum : null;
      }
      return !this.allowNullableNumber ? ConditionError.NullableNumber : null;
    }
    return !this.allowNumber ? ConditionError.Number : null;
  }

  start(this: Pinned<StrictBooleanExpressions>, given: File): true | null {
    return true;
  }

  /** Checks whether the type of a node is allowed in a boolean context. */
  checkNode(this: Pinned<StrictBooleanExpressions>, node: Expr, cx: Pinned<Cx<Pinned<StrictBooleanExpressions>>>): void {
    const self = this;
    if (isAlwaysBoolean(node)) return;
    const ty = getConstrainedTypeAtLocation(node);
    if (ty.isUnresolved()) return;
    const types = unionConstituents(ty);
    let reportType: ConditionError | null;
    if (cx.base.file.language.isOxlint) {
      reportType = self.checkConditionTypeIter(types.iter());
    } else {
      const room = pinned(types.iter());
      reportType = self.determineReportType(
        inspectVariantTypes(
          new Pulled<Type>(
            [],
            (function* (): Generator<Type> {
              for (let next = room.next(); next !== null; next = room.next()) yield next;
            })(),
          ),
        ),
      );
    }
    if (reportType !== null) {
      const report = pinned(cx.report(node, conditionErrorMessage(reportType)).data("context", "conditional"));
      suggestForConditionError(report, node, reportType).drop();
    }
  }

  /**
   * Traverses the operands of a logical expression. Checks anything else, unless it isn't a condition and is only
   * evaluated for its side effects.
   */
  traverseNode(
    this: Pinned<StrictBooleanExpressions>,
    node: Expr,
    isCondition: boolean,
    cx: Pinned<Cx<Pinned<StrictBooleanExpressions>>>,
  ): void {
    this.traverse(node.withJsdocCast(), isCondition, cx);
  }

  /** `node` must already be inside its JSDoc cast, if it has one. */
  traverse(
    this: Pinned<StrictBooleanExpressions>,
    node: Expr,
    isCondition: boolean,
    cx: Pinned<Cx<Pinned<StrictBooleanExpressions>>>,
  ): void {
    const pending = pinned(new Vec<[Expr, boolean]>(128));
    pending.push([node, isCondition]);
    while (pending.length > 0) {
      const [node, isCondition] = pending.pop();
      const kind = node.kind();
      if (kind.kind === ExprKindTag.Binary && (kind.op === BinOp.And || kind.op === BinOp.Or)) {
        const { left, right } = kind;
        // The left operand is always a condition.
        pending.push([left.withJsdocCast(), true]);
        pending.push([right.withJsdocCast(), isCondition]);
      } else if (isCondition) {
        this.checkNode(node, cx);
      }
    }
  }

  /** Reports an array method predicate that doesn't return a boolean. */
  checkArrayMethodCallPredicate(
    this: Pinned<StrictBooleanExpressions>,
    predicateNode: Expr,
    cx: Pinned<Cx<Pinned<StrictBooleanExpressions>>>,
  ): void {
    const isOxlint = cx.base.file.language.isOxlint;
    const function_ = predicateNode.asFn();
    if (function_ !== null && function_.isAsync()) {
      cx.report(predicateNode, PREDICATE_CANNOT_BE_ASYNC).drop();
      return;
    }
    const predicateType = predicateNode.ty();
    if (predicateType.isUnresolved()) return;
    const flattenTypes = pinned(new Vec<Type>(96));
    const seen = pinned(IdSet.new<Type>());
    const iterator = pinned(predicateType.getCallSignatures().intoIter());
    for (let signature = iterator.next(); signature !== null; signature = iterator.next()) {
      const ty = signature.getReturnType();
      const typeParameter = isTypeParameter(ty);
      const ty2 =
        typeParameter && isOxlint ? (getConstraintOfTypeParameter(ty) ?? ty) : typeParameter ? (ty.getBaseConstraintOfType() ?? ty) : ty;
      if (ty2.isUnresolved()) return;
      const iterator2 = pinned(unionConstituents(ty2).intoIter());
      for (let constituent = iterator2.next(); constituent !== null; constituent = iterator2.next()) {
        if (seen.insert(constituent)) flattenTypes.push(constituent);
      }
    }
    const reportType = isOxlint
      ? this.checkCondition(flattenTypes.all())
      : this.determineReportType(inspectVariantTypes(new Pulled<Type>(flattenTypes.all())));
    if (reportType === null) return;
    // oxlint reports the call.
    const parent = predicateNode.parent();
    const reportSpan = parent.kind === NodeKind.Expr && cx.base.file.language.isOxlint ? parent.value.span() : predicateNode.span();
    let report = pinned(cx.report(reportSpan, conditionErrorMessage(reportType)).data("context", "array predicate return type"));
    let reportLives = true;
    try {
      if (function_ !== null) {
        const body = function_.body();
        if (body.kind === FnBodyKind.Expr) {
          const body2 = body.value;
          reportLives = false;
          const next = pinned(suggestForConditionError(report, body2, reportType));
          if (reportLives) report.drop();
          report = next;
          reportLives = true;
        }
        if (function_.returnType() === null) {
          reportLives = false;
          report.suggest(EXPLICIT_BOOLEAN_RETURN_TYPE, fixer => addBooleanReturnType(fixer, predicateNode, function_)).drop();
          return;
        }
        return;
      }
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }

  traverseCallExpression(this: Pinned<StrictBooleanExpressions>, node: Expr, cx: Pinned<Cx<Pinned<StrictBooleanExpressions>>>): void {
    const call = node.asCall();
    if (call === null) return;
    const firstArgument = call.args().first(Expr);
    if (firstArgument === null) return;
    const assertedArgument = findTruthinessAssertedArgument(node);
    for (const argument of call.args().each(Expr)) {
      if (assertedArgument !== null && assertedArgument.eq2(argument)) this.traverseNode(argument, true, cx);
      else if (isLogicalExpression(argument.withJsdocCast())) this.traverseNode(argument, false, cx);
    }
    if (isArrayMethodCallWithPredicate(node)) this.checkArrayMethodCallPredicate(firstArgument, cx);
  }

  static new(options: Lasting<Json[]>): StrictBooleanExpressions {
    const options2 = optionsObject(options, 0);
    return new StrictBooleanExpressions(
      /* allowAny */ objectBoolOr(options2, "allowAny", false),
      /* allowNullableBoolean */ objectBoolOr(options2, "allowNullableBoolean", false),
      /* allowNullableEnum */ objectBoolOr(options2, "allowNullableEnum", false),
      /* allowNullableNumber */ objectBoolOr(options2, "allowNullableNumber", false),
      /* allowNullableObject */ objectBoolOr(options2, "allowNullableObject", true),
      /* allowNullableString */ objectBoolOr(options2, "allowNullableString", false),
      /* allowNumber */ objectBoolOr(options2, "allowNumber", true),
      /* allowRuleToRunWithoutStrictNullChecks */ objectBoolOr(options2, "allowRuleToRunWithoutStrictNullChecksIKnowWhatIAmDoing", false),
      /* allowString */ objectBoolOr(options2, "allowString", true),
    );
  }

  narrow(this: Pinned<StrictBooleanExpressions>, file: File): On {
    const compilerOptions = typesCompilerOptions(file);
    if (!isStrictCompilerOptionEnabled(compilerOptions, CompilerOption.StrictNullChecks) && !this.allowRuleToRunWithoutStrictNullChecks)
      return CONDITIONS.finish();
    return CONDITIONS.copy();
  }

  onExpr(this: Pinned<StrictBooleanExpressions>, node: Expr, cx: Pinned<Cx<Pinned<StrictBooleanExpressions>>>): void {
    const kind = node.kind();
    switch (kind.kind) {
      case ExprKindTag.Cond:
        this.traverseNode(kind.test, true, cx);
        return;
      case ExprKindTag.Unary:
        if (kind.op === UnOp.Not) {
          this.traverseNode(kind.operand, true, cx);
          return;
        }
        break;
      case ExprKindTag.Binary:
        // A logical expression on its own is control flow, not a condition.
        if (isLogicalExpression(node) && !isTraversedFromParent(node)) {
          this.traverse(node, false, cx);
          return;
        }
        return;
    }
  }

  onStmt(this: Pinned<StrictBooleanExpressions>, node: Stmt, cx: Pinned<Cx<Pinned<StrictBooleanExpressions>>>): void {
    const kind = node.kind();
    if (
      kind.kind === StmtKindTag.If ||
      kind.kind === StmtKindTag.While ||
      kind.kind === StmtKindTag.DoWhile ||
      (kind.kind === StmtKindTag.For && kind.test !== null)
    ) {
      const test =
        kind.kind === StmtKindTag.If
          ? getTestOfStmtKind(kind)
          : kind.kind === StmtKindTag.While
            ? getTestOfStmtKind(kind)
            : kind.kind === StmtKindTag.DoWhile
              ? getTestOfStmtKind(kind)
              : kind.kind === StmtKindTag.For && kind.test !== null
                ? getTestOfStmtKind_2(kind)!
                : unreachable();
      this.traverseNode(test, true, cx);
    }
  }

  onNode(this: Pinned<StrictBooleanExpressions>, node: Node, cx: Pinned<Cx<Pinned<StrictBooleanExpressions>>>): void {
    "use inline";
    if (node.kind === NodeKind.Expr) {
      const node2 = node.value;
      this.traverseCallExpression(node2, cx);
    }
  }

  finish(this: Pinned<StrictBooleanExpressions>, cx: Pinned<Cx<Pinned<StrictBooleanExpressions>>>): void {
    reportAtLineZero(cx, NO_STRICT_NULL_CHECK);
  }
}

const CONDITION_ERROR_ANY: Message = Message.new(
  "conditionErrorAny",
  "Unexpected any value in {{context}}. An explicit comparison or type conversion is required.",
);

const CONDITION_ERROR_NULLABLE_BOOLEAN: Message = Message.new(
  "conditionErrorNullableBoolean",
  "Unexpected nullable boolean value in {{context}}. Please handle the nullish case explicitly.",
);

const CONDITION_ERROR_NULLABLE_ENUM: Message = Message.new(
  "conditionErrorNullableEnum",
  "Unexpected nullable enum value in {{context}}. Please handle the nullish/zero/NaN cases explicitly.",
);

const CONDITION_ERROR_NULLABLE_NUMBER: Message = Message.new(
  "conditionErrorNullableNumber",
  "Unexpected nullable number value in {{context}}. Please handle the nullish/zero/NaN cases explicitly.",
);

const CONDITION_ERROR_NULLABLE_OBJECT: Message = Message.new(
  "conditionErrorNullableObject",
  "Unexpected nullable object value in {{context}}. An explicit null check is required.",
);

const CONDITION_ERROR_NULLABLE_STRING: Message = Message.new(
  "conditionErrorNullableString",
  "Unexpected nullable string value in {{context}}. Please handle the nullish/empty cases explicitly.",
);

const CONDITION_ERROR_NULLISH: Message = Message.new(
  "conditionErrorNullish",
  "Unexpected nullish value in conditional. The condition is always false.",
);

const CONDITION_ERROR_NUMBER: Message = Message.new(
  "conditionErrorNumber",
  "Unexpected number value in {{context}}. An explicit zero/NaN check is required.",
);

const CONDITION_ERROR_OBJECT: Message = Message.new(
  "conditionErrorObject",
  "Unexpected object value in {{context}}. The condition is always true.",
);

const CONDITION_ERROR_OTHER: Message = Message.new(
  "conditionErrorOther",
  "Unexpected value in conditional. A boolean expression is required.",
);

const CONDITION_ERROR_STRING: Message = Message.new(
  "conditionErrorString",
  "Unexpected string value in {{context}}. An explicit empty string check is required.",
);

const CONDITION_FIX_COMPARE_ARRAY_LENGTH_NONZERO: Message = Message.new(
  "conditionFixCompareArrayLengthNonzero",
  "Change condition to check array's length (`value.length > 0`)",
);

const CONDITION_FIX_COMPARE_ARRAY_LENGTH_ZERO: Message = Message.new(
  "conditionFixCompareArrayLengthZero",
  "Change condition to check array's length (`value.length === 0`)",
);

const CONDITION_FIX_COMPARE_EMPTY_STRING: Message = Message.new(
  "conditionFixCompareEmptyString",
  'Change condition to check for empty string (`value !== ""`)',
);

const CONDITION_FIX_COMPARE_FALSE: Message = Message.new(
  "conditionFixCompareFalse",
  "Change condition to check if false (`value === false`)",
);

const CONDITION_FIX_COMPARE_NAN: Message = Message.new(
  "conditionFixCompareNaN",
  "Change condition to check for NaN (`!Number.isNaN(value)`)",
);

const CONDITION_FIX_COMPARE_STRING_LENGTH: Message = Message.new(
  "conditionFixCompareStringLength",
  "Change condition to check string's length (`value.length !== 0`)",
);

const CONDITION_FIX_COMPARE_TRUE: Message = Message.new("conditionFixCompareTrue", "Change condition to check if true (`value === true`)");

const CONDITION_FIX_COMPARE_ZERO: Message = Message.new("conditionFixCompareZero", "Change condition to check for 0 (`value !== 0`)");

const CONDITION_FIX_DEFAULT_FALSE: Message = Message.new(
  "conditionFixDefaultFalse",
  "Explicitly treat nullish value the same as false (`value ?? false`)",
);

const EXPLICIT_BOOLEAN_RETURN_TYPE: Message = Message.new("explicitBooleanReturnType", "Add an explicit `boolean` return type annotation.");

const NO_STRICT_NULL_CHECK: Message = Message.new(
  "noStrictNullCheck",
  "This rule requires the `strictNullChecks` compiler option to be turned on to function correctly.",
);

const PREDICATE_CANNOT_BE_ASYNC: Message = Message.new(
  "predicateCannotBeAsync",
  "Predicate function should not be 'async'; expected a boolean return type.",
);

const enum ConditionError {
  Any,
  NullableBoolean,
  NullableEnum,
  NullableNumber,
  NullableObject,
  NullableString,
  Nullish,
  Number,
  Object,
  Other,
  String,
}

function conditionErrorMessage(self: ConditionError): Message {
  switch (self) {
    case ConditionError.Any:
      return CONDITION_ERROR_ANY;
    case ConditionError.NullableBoolean:
      return CONDITION_ERROR_NULLABLE_BOOLEAN;
    case ConditionError.NullableEnum:
      return CONDITION_ERROR_NULLABLE_ENUM;
    case ConditionError.NullableNumber:
      return CONDITION_ERROR_NULLABLE_NUMBER;
    case ConditionError.NullableObject:
      return CONDITION_ERROR_NULLABLE_OBJECT;
    case ConditionError.NullableString:
      return CONDITION_ERROR_NULLABLE_STRING;
    case ConditionError.Nullish:
      return CONDITION_ERROR_NULLISH;
    case ConditionError.Number:
      return CONDITION_ERROR_NUMBER;
    case ConditionError.Object:
      return CONDITION_ERROR_OBJECT;
    case ConditionError.Other:
      return CONDITION_ERROR_OTHER;
    default:
      return CONDITION_ERROR_STRING;
  }
}

const ANY: u16 = 1 << 0;

const BOOLEAN: u16 = 1 << 1;

const ENUM: u16 = 1 << 2;

const NEVER: u16 = 1 << 3;

const NULLISH: u16 = 1 << 4;

const NUMBER: u16 = 1 << 5;

const OBJECT: u16 = 1 << 6;

const STRING: u16 = 1 << 7;

const TRUTHY_BOOLEAN: u16 = 1 << 8;

const TRUTHY_NUMBER: u16 = 1 << 9;

const TRUTHY_STRING: u16 = 1 << 10;

function wrap(message: Message, before: string, after: string): Suggestion {
  return new Suggestion(message, /* replacesNegation */ false, before, after);
}

function wrapInPlaceOfNegation(message: Message, before: string, after: string): Suggestion {
  return new Suggestion(message, /* replacesNegation */ true, before, after);
}

const DEFAULT_FALSE: Suggestion = wrap(CONDITION_FIX_DEFAULT_FALSE, "", " ?? false");

const SUGGESTIONS_ANY: Lasting<Suggestion[]> = [CAST_BOOLEAN];

const SUGGESTIONS_NULLABLE_BOOLEAN: Lasting<Suggestion[]> = [DEFAULT_FALSE, wrap(CONDITION_FIX_COMPARE_TRUE, "", " === true")];

const SUGGESTIONS_NULLABLE_BOOLEAN_NEGATED: Lasting<Suggestion[]> = [
  DEFAULT_FALSE,
  wrapInPlaceOfNegation(CONDITION_FIX_COMPARE_FALSE, "", " === false"),
];

const SUGGESTIONS_NULLABLE: Lasting<Suggestion[]> = [COMPARE_NOT_NULLISH];

const SUGGESTIONS_NULLABLE_NEGATED: Lasting<Suggestion[]> = [COMPARE_NULLISH];

const SUGGESTIONS_NULLABLE_NUMBER: Lasting<Suggestion[]> = SUGGESTIONS_NULLABLE_NUMBER_TABLE;

const SUGGESTIONS_NULLABLE_NUMBER_NEGATED: Lasting<Suggestion[]> = SUGGESTIONS_NULLABLE_NUMBER_NEGATED_TABLE;

const SUGGESTIONS_NULLABLE_STRING: Lasting<Suggestion[]> = SUGGESTIONS_NULLABLE_STRING_TABLE;

const SUGGESTIONS_NULLABLE_STRING_NEGATED: Lasting<Suggestion[]> = SUGGESTIONS_NULLABLE_STRING_NEGATED_TABLE;

const SUGGESTIONS_ARRAY_LENGTH: Lasting<Suggestion[]> = [wrap(CONDITION_FIX_COMPARE_ARRAY_LENGTH_NONZERO, "", " > 0")];

const SUGGESTIONS_ARRAY_LENGTH_NEGATED: Lasting<Suggestion[]> = [
  wrapInPlaceOfNegation(CONDITION_FIX_COMPARE_ARRAY_LENGTH_ZERO, "", " === 0"),
];

const SUGGESTIONS_NUMBER: Lasting<Suggestion[]> = [
  wrap(CONDITION_FIX_COMPARE_ZERO, "", " !== 0"),
  wrap(CONDITION_FIX_COMPARE_NAN, "!Number.isNaN(", ")"),
  CAST_BOOLEAN,
];

const SUGGESTIONS_NUMBER_NEGATED: Lasting<Suggestion[]> = [
  wrapInPlaceOfNegation(CONDITION_FIX_COMPARE_ZERO, "", " === 0"),
  wrapInPlaceOfNegation(CONDITION_FIX_COMPARE_NAN, "Number.isNaN(", ")"),
  CAST_BOOLEAN_NEGATED,
];

const SUGGESTIONS_STRING: Lasting<Suggestion[]> = [
  wrap(CONDITION_FIX_COMPARE_STRING_LENGTH, "", ".length > 0"),
  wrap(CONDITION_FIX_COMPARE_EMPTY_STRING, "", ' !== ""'),
  CAST_BOOLEAN,
];

const SUGGESTIONS_STRING_NEGATED: Lasting<Suggestion[]> = [
  wrapInPlaceOfNegation(CONDITION_FIX_COMPARE_STRING_LENGTH, "", ".length === 0"),
  wrapInPlaceOfNegation(CONDITION_FIX_COMPARE_EMPTY_STRING, "", ' === ""'),
  CAST_BOOLEAN_NEGATED,
];

function isLogicalNegationExpression(node: Node): boolean {
  "use inline";
  if (node.kind === NodeKind.Expr) {
    const kind = node.value.kind();
    if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Not) return true;
  }
  return false;
}

function isArrayLengthExpression(node: Expr): boolean {
  // A whole optional chain is a `ChainExpression`, not a `MemberExpression`.
  if (node.isChainRoot()) return false;
  const kind = node.kind();
  if (kind.kind === ExprKindTag.Dot) {
    const obj = kind.obj;
    return kind.name.name.is("length") && isTypeArrayTypeOrUnionOfArrayTypes(getConstrainedTypeAtLocation(obj));
  }
  return false;
}

/** `type Foo = boolean & { __brand: 'Foo' }` */
function isBrandedBoolean(ty: Type): boolean {
  if (!ty.isIntersection()) return false;
  const iterator = pinned(ty.types().iter());
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (next.hasFlags(TYPE_FLAGS_BOOLEAN | TYPE_FLAGS_BOOLEAN_LITERAL)) {
      found = true;
      break;
    }
  }
  return found;
}

/** True if the type is `boolean`, `true` or `false` regardless of the operands. */
function isAlwaysBoolean(node: Expr): boolean {
  const kind = node.kind();
  switch (kind.kind) {
    case ExprKindTag.True:
    case ExprKindTag.False:
      return true;
    case ExprKindTag.Unary: {
      const op = kind.op;
      if (op === UnOp.Not || op === UnOp.Delete) return true;
      return false;
    }
    case ExprKindTag.Binary:
      switch (kind.op) {
        case BinOp.EqEq:
        case BinOp.NotEq:
        case BinOp.EqEqEq:
        case BinOp.NotEqEq:
        case BinOp.Lt:
        case BinOp.Le:
        case BinOp.Gt:
        case BinOp.Ge:
        case BinOp.In:
        case BinOp.Instanceof:
          return true;
        default:
          return false;
      }
      break;
    default:
      return false;
  }
}

/**
 * True if the listener for the logical expression `node`'s parent already traverses `node`. Upstream then finds `node`
 * in its `traversedNodes`, because a parent is visited before its children.
 */
function isTraversedFromParent(node: Expr): boolean {
  if (!node.withJsdocCast().eq2(node)) return false;
  const parent = node.parent();
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    switch (kind.kind) {
      case ExprKindTag.Cond:
        return kind.test.eq2(node);
      case ExprKindTag.Unary:
        return kind.op === UnOp.Not;
      case ExprKindTag.Binary: {
        const op = kind.op;
        if (op === BinOp.And || op === BinOp.Or) return true;
        return false;
      }
      case ExprKindTag.Call: {
        const call = kind.value;
        // Every argument that's a logical expression, asserted or not.
        return !call.callee().eq2(node);
      }
      default:
        return false;
    }
  } else {
    if (parent.kind === NodeKind.Stmt) {
      const parent2 = parent.value;
      const kind = parent2.kind();
      if (kind.kind === StmtKindTag.If || kind.kind === StmtKindTag.While || kind.kind === StmtKindTag.DoWhile) return kind.test.eq2(node);
      if (kind.kind === StmtKindTag.For) {
        const test = kind.test;
        return test !== null && test.eq2(node);
      }
      return false;
    }
    return false;
  }
}

/** Checks the variants of a union for the types that matter. */
function inspectVariantTypes(types: Pulled<Type>): u16 {
  const nullish = TYPE_FLAGS_NULL | TYPE_FLAGS_UNDEFINED | TYPE_FLAGS_VOID_LIKE;
  const numberLike = TYPE_FLAGS_NUMBER_LIKE | TYPE_FLAGS_BIG_INT_LIKE;
  const any_ = TYPE_FLAGS_TYPE_PARAMETER | TYPE_FLAGS_ANY | TYPE_FLAGS_UNKNOWN;
  const notAnObject = (nullish | TYPE_FLAGS_BOOLEAN_LIKE | TYPE_FLAGS_STRING_LIKE | numberLike | any_ | TYPE_FLAGS_NEVER) >>> 0;
  let variantTypes: u16 = 0;
  let booleans: i32 = 0;
  let isFirstBooleanTrue: boolean = false;
  let hasStrings: boolean = false;
  let hasNumbers: boolean = false;
  let hasObjects: boolean = false;
  let areStringsTruthy: boolean = true;
  let areNumbersTruthy: boolean = true;
  let hasBrandedBoolean: boolean = false;
  while (!!types.has()) {
    const ty = types.take();
    const flags = ty.flags();
    if ((flags & nullish) !== 0) variantTypes |= NULLISH;
    if ((flags & TYPE_FLAGS_BOOLEAN_LIKE) !== 0) {
      if (booleans === 0) isFirstBooleanTrue = isTrueLiteralType(ty);
      booleans = (booleans + 1) | 0;
    }
    if ((flags & TYPE_FLAGS_STRING_LIKE) !== 0) {
      hasStrings = true;
      areStringsTruthy =
        areStringsTruthy &&
        (flags & TYPE_FLAGS_STRING_LITERAL) !== 0 &&
        isSomeAnd(ty.stringValue(), stringValue => stringValue.length !== 0);
    }
    if ((flags & numberLike) !== 0) {
      hasNumbers = true;
      areNumbersTruthy =
        areNumbersTruthy && (flags & TYPE_FLAGS_NUMBER_LITERAL) !== 0 && isSomeAnd(ty.numberValue(), numberValue => numberValue !== 0);
    }
    if ((flags & TYPE_FLAGS_ENUM_LIKE) !== 0) variantTypes |= ENUM;
    if ((flags & notAnObject) === 0) {
      hasObjects = true;
      hasBrandedBoolean = hasBrandedBoolean || isBrandedBoolean(ty);
    }
    if ((flags & any_) !== 0) variantTypes |= ANY;
    if ((flags & TYPE_FLAGS_NEVER) !== 0) variantTypes |= NEVER;
  }
  // `true` or `false` is one type, `boolean` is both.
  if (booleans === 1 && isFirstBooleanTrue) variantTypes |= TRUTHY_BOOLEAN;
  else if (booleans === 1 || booleans === 2) variantTypes |= BOOLEAN;
  if (hasStrings) variantTypes |= areStringsTruthy ? TRUTHY_STRING : STRING;
  if (hasNumbers) variantTypes |= areNumbersTruthy ? TRUTHY_NUMBER : NUMBER;
  if (hasObjects) variantTypes |= hasBrandedBoolean ? BOOLEAN : OBJECT;
  return variantTypes;
}

/** tsgolint's `typeVariant`. */
const enum TypeVariant {
  Nullish,
  Boolean,
  String,
  Number,
  BigInt,
  Object,
  Any,
  Unknown,
  Never,
  Mixed,
  Generic,
}

/** tsgolint's `typeInfo`. */
class TypeInfo implements Value {
  constructor(
    readonly variant: TypeVariant,
    readonly isNullable: boolean,
    readonly isTruthy: boolean,
    readonly isEnum: boolean,
  ) {}
}

/** tsgolint's `analyzeTypePart`. `checkCondition` doesn't depend on whether a bigint is truthy. */
function analyzeTypePart(ty: Type): TypeInfo {
  const flags = ty.flags();
  let isTruthy: boolean = false;
  let isEnum: boolean = false;
  let variant: TypeVariant;
  if ((flags & TYPE_FLAGS_INTERSECTION) !== 0) {
    const iterator = pinned(ty.types().iter());
    let found: boolean = false;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (analyzeTypePart(next).variant === TypeVariant.Boolean) {
        found = true;
        break;
      }
    }
    if (found) variant = TypeVariant.Boolean;
    else variant = TypeVariant.Object;
  } else if ((flags & TYPE_FLAGS_TYPE_PARAMETER) !== 0) {
    variant = TypeVariant.Generic;
  } else if ((flags & TYPE_FLAGS_ANY) !== 0) {
    variant = TypeVariant.Any;
  } else if ((flags & TYPE_FLAGS_UNKNOWN) !== 0) {
    variant = TypeVariant.Unknown;
  } else if ((flags & TYPE_FLAGS_NEVER) !== 0) {
    variant = TypeVariant.Never;
  } else if ((flags & (TYPE_FLAGS_NULL | TYPE_FLAGS_UNDEFINED | TYPE_FLAGS_VOID_LIKE)) !== 0) {
    variant = TypeVariant.Nullish;
  } else if ((flags & TYPE_FLAGS_BOOLEAN_LIKE) !== 0) {
    isTruthy = isTrueLiteralType(ty);
    variant = TypeVariant.Boolean;
  } else if ((flags & TYPE_FLAGS_ENUM_LIKE) !== 0) {
    isEnum = true;
    if ((flags & TYPE_FLAGS_STRING_LITERAL) !== 0) variant = TypeVariant.String;
    else variant = TypeVariant.Number;
  } else if ((flags & TYPE_FLAGS_STRING_LIKE) !== 0) {
    isTruthy = (flags & TYPE_FLAGS_STRING_LITERAL) !== 0 && isSomeAnd(ty.stringValue(), stringValue => stringValue.length !== 0);
    variant = TypeVariant.String;
  } else if ((flags & TYPE_FLAGS_NUMBER_LIKE) !== 0) {
    isTruthy = (flags & TYPE_FLAGS_NUMBER_LITERAL) !== 0 && isSomeAnd(ty.numberValue(), numberValue => numberValue !== 0);
    variant = TypeVariant.Number;
  } else if ((flags & TYPE_FLAGS_BIG_INT_LIKE) !== 0) {
    variant = TypeVariant.BigInt;
  } else if ((flags & (TYPE_FLAGS_ES_SYMBOL_LIKE | TYPE_FLAGS_OBJECT | TYPE_FLAGS_NON_PRIMITIVE)) !== 0) {
    variant = TypeVariant.Object;
  } else {
    variant = TypeVariant.Mixed;
  }
  return new TypeInfo(variant, /* isNullable */ false, isTruthy, isEnum);
}

/** tsgolint's `analyzeTypeParts`. */
function analyzeTypeParts(types: Lasting<Type[]>): TypeInfo {
  let variant: TypeVariant | null = null;
  let isNullable: boolean = false;
  let isTruthy: boolean = false;
  let isEnum: boolean = false;
  let metNotTruthy: boolean = false;
  for (const part of types) {
    const part2 = analyzeTypePart(part);
    if (part2.variant === TypeVariant.Nullish) isNullable = true;
    else if (variant === null) variant = part2.variant as TypeVariant | null;
    else if (variant !== part2.variant) variant = TypeVariant.Mixed;
    isEnum = isEnum || part2.isEnum;
    const variant2 = part2.variant;
    const isPrimitive =
      variant2 === TypeVariant.Boolean ||
      variant2 === TypeVariant.Number ||
      variant2 === TypeVariant.String ||
      variant2 === TypeVariant.BigInt;
    if (isPrimitive && !metNotTruthy) {
      isTruthy = part2.isTruthy;
      metNotTruthy = !part2.isTruthy;
    }
  }
  // Only nullish parts means nullish. No parts at all means mixed.
  const variant2 = variant ?? (isNullable ? TypeVariant.Nullish : TypeVariant.Mixed);
  return new TypeInfo(variant2, isNullable, isTruthy, isEnum);
}

/** tsgolint's `analyzeTypeParts`. */
function analyzeTypeParts_TypeIter(types: Pinned<TypeIter>): TypeInfo {
  let variant: TypeVariant | null = null;
  let isNullable: boolean = false;
  let isTruthy: boolean = false;
  let isEnum: boolean = false;
  let metNotTruthy: boolean = false;
  for (let part = types.next(); part !== null; part = types.next()) {
    const part2 = analyzeTypePart(part);
    if (part2.variant === TypeVariant.Nullish) isNullable = true;
    else if (variant === null) variant = part2.variant as TypeVariant | null;
    else if (variant !== part2.variant) variant = TypeVariant.Mixed;
    isEnum = isEnum || part2.isEnum;
    const variant2 = part2.variant;
    const isPrimitive =
      variant2 === TypeVariant.Boolean ||
      variant2 === TypeVariant.Number ||
      variant2 === TypeVariant.String ||
      variant2 === TypeVariant.BigInt;
    if (isPrimitive && !metNotTruthy) {
      isTruthy = part2.isTruthy;
      metNotTruthy = !part2.isTruthy;
    }
  }
  // Only nullish parts means nullish. No parts at all means mixed.
  const variant2 = variant ?? (isNullable ? TypeVariant.Nullish : TypeVariant.Mixed);
  return new TypeInfo(variant2, isNullable, isTruthy, isEnum);
}

function getSuggestionsForConditionError(node: Expr, conditionError: ConditionError): Lasting<Suggestion[]> {
  const isNegated = isLogicalNegationExpression(node.parent());
  switch (conditionError) {
    case ConditionError.Any:
      return SUGGESTIONS_ANY;
    case ConditionError.NullableBoolean:
      if (!isNegated) return SUGGESTIONS_NULLABLE_BOOLEAN;
      if (isNegated) return SUGGESTIONS_NULLABLE_BOOLEAN_NEGATED;
      unreachable();
    case ConditionError.NullableEnum:
    case ConditionError.NullableObject:
      if (!isNegated) return SUGGESTIONS_NULLABLE;
      if (isNegated) return SUGGESTIONS_NULLABLE_NEGATED;
      unreachable();
    case ConditionError.NullableNumber:
      if (!isNegated) return SUGGESTIONS_NULLABLE_NUMBER;
      if (isNegated) return SUGGESTIONS_NULLABLE_NUMBER_NEGATED;
      unreachable();
    case ConditionError.NullableString:
      if (!isNegated) return SUGGESTIONS_NULLABLE_STRING;
      if (isNegated) return SUGGESTIONS_NULLABLE_STRING_NEGATED;
      unreachable();
    case ConditionError.Number:
      if (!isNegated && isArrayLengthExpression(node)) return SUGGESTIONS_ARRAY_LENGTH;
      if (isNegated && isArrayLengthExpression(node)) return SUGGESTIONS_ARRAY_LENGTH_NEGATED;
      if (!isNegated) return SUGGESTIONS_NUMBER;
      if (isNegated) return SUGGESTIONS_NUMBER_NEGATED;
      unreachable();
    case ConditionError.String:
      if (!isNegated) return SUGGESTIONS_STRING;
      if (isNegated) return SUGGESTIONS_STRING_NEGATED;
      unreachable();
    default:
      return [];
  }
}

/** Adds `getSuggestionsForConditionError(node, conditionError)` to `report`. */
function suggestForConditionError(report: Pinned<Report>, node: Expr, conditionError: ConditionError): Report {
  let reportLives = true;
  try {
    for (const suggestion of getSuggestionsForConditionError(node, conditionError)) {
      reportLives = false;
      const next = pinned(
        report.suggest(suggestion.message, (fixer: File): Pinned<Fix> => {
          const parent = node.parent();
          let node2: Expr;
          let innerNodes: Lasting<Expr[]>;
          if (parent.kind === NodeKind.Expr && suggestion.replacesNegation) {
            node2 = parent.value;
            innerNodes = [node];
          } else {
            node2 = node;
            innerNodes = [];
          }
          return getWrappingFixer(
            fixer,
            new WrappingFixerParams(node2, innerNodes, (code: Lasting<Bytes[]>): Pinned<Buf> =>
              concat(bytesNear(suggestion.before), code[0], bytesNear(suggestion.after)),
            ),
          );
        }),
      );
      if (reportLives) report.drop();
      report = next;
      reportLives = true;
    }
    reportLives = false;
    return report.moved();
  } finally {
    if (reportLives) report.drop();
  }
}

/** The fix of `explicitBooleanReturnType`. */
function addBooleanReturnType(fixer: File, predicateNode: Expr, function_: Func): Pinned<Vec<Pinned<Fix>>> | null {
  const thisParam = function_.thisParam();
  const all: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
  const iterator: Pinned<Iter<Param>> = function_.params().intoIter();
  let only: Param | null = null;
  outer: {
    for (let next: Param | null = iterator.nextBack(Param); next !== null; next = iterator.nextBack(Param)) {
      only = next;
      break outer;
    }
    for (let i = all.length - 1; i >= 0; i--) {
      only = all[i];
      break outer;
    }
  }
  if (only !== null && function_.isArrow() && isParenlessArrowFunction(function_)) {
    const at = estreeSpan({ kind: NodeKind.Param, value: only });
    return vecOf<Pinned<Fix>>([pinned(fixerInsertBefore(fixer, at, "(")), pinned(fixerInsertAfter(fixer, at, "): boolean"))]);
  }
  let closingParenthesis: TokensToken | null;
  if (only !== null) {
    const iterator = pinned(tokensAfter(fixer, estreeSpan({ kind: NodeKind.Param, value: only })));
    let token: TokensToken | null = null;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (isText(next.value(), ")")) {
        token = next;
        break;
      }
    }
    closingParenthesis = token;
  } else {
    const iterator = pinned(tokensIn(fixer, predicateNode));
    let token: TokensToken | null = null;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (isText(next.value(), ")")) {
        token = next;
        break;
      }
    }
    closingParenthesis = token;
  }
  if (closingParenthesis === null) return null;
  return vecOf<Pinned<Fix>>([pinned(fixerInsertAfter(fixer, closingParenthesis, ": boolean"))]);
}

const CONDITIONS: Pinned<On> = On.new()
  .withExprs([ExprTag.Cond, ExprTag.Unary, ExprTag.Binary])
  .withStmts([StmtTag.If, StmtTag.While, StmtTag.DoWhile, StmtTag.For])
  .withNodes(nodeTagsExprs(newNodeTags(), [ExprTag.Call]));
