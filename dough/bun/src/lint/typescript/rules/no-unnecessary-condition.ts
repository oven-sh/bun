"use on demand";
"use among threads";
import { Buf, charIn, charInBytes, chars, orderOfBytes, textOf } from "../../../../rust/buf.ts";
import { type Bytes, isSame, isText, startsWithText } from "../../../../rust/bytes.ts";
import { orderOf, unreachable } from "../../../../rust/core.ts";
import { parseI128 } from "../../../../rust/rare.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { latin1, rawEquals } from "dough";
import { OfBuf } from "../../../common/manuals.ts";
import { FnBodyKind } from "../../ast/decl.ts";
import { Expr, ExprKindTag, binOpText } from "../../ast/expr.ts";
import { endOfTokenBefore, slice } from "../../ast/index.ts";
import type { Ident } from "../../ast/name.ts";
import { nodeEq } from "../../ast/node.ts";
import { type Case, Stmt, StmtKindTag, StmtTag, getTestOfStmtKind, getTestOfStmtKind_2 } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { fixerReplace } from "../../fix.ts";
import { objectBool, objectBoolOr, objectStr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, NODE_TAGS_CASE, On, PRESETS_STRICT_TYPE_CHECKED, nodeTagsExprs, nodeTagsStmts } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { skipTrivia } from "../../tokens/index.ts";
import { typesCompilerOptions } from "../../types/index.ts";
import { IndexInfo } from "../../types/signature.ts";
import { TsSymbol } from "../../types/symbol.ts";
import {
  CompilerOption,
  getCallSignaturesOfType,
  isBooleanLiteralType,
  isCompilerOptionEnabled,
  isStrictCompilerOptionEnabled,
  isTrueLiteralType,
  unionConstituents,
} from "../../types/tsutils.ts";
import { type Type, TypeStructureKind } from "../../types/ty.ts";
import { findTruthinessAssertedArgument, findTypeGuardAssertedArgument } from "../../types/utils/assertion-function-utils.ts";
import { getConstraintInfo, getConstraintOfTypeParameter } from "../../types/utils/get-constraint-info.ts";
import { getTypeName } from "../../types/utils/get-type-name.ts";
import { getValueOfLiteralType } from "../../types/utils/get-value-of-literal-type.ts";
import { getConstrainedTypeAtLocation } from "../../types/utils/index.ts";
import { isArrayMethodCallWithPredicate } from "../../types/utils/is-array-method-call-with-predicate.ts";
import { isNullableType, isTypeAnyType, isTypeUnknownType } from "../../types/utils/predicates.ts";
import { getTypeOfPropertyOfName } from "../../types/utils/property-types.ts";
import { isPossiblyFalsy, isPossiblyTruthy } from "../../types/utils/truthiness-utils.ts";
import { isTypeFlagSet } from "../../types/utils/type-flag-utils.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { isLiteral } from "../../utils/ast-utils.ts";
import {
  type StaticValue,
  StaticValueKind,
  staticValueJsCompare,
  staticValueJsLooseEquals,
  staticValueJsStrictEquals,
  staticValueString_U8s,
  staticValueToJsString,
} from "../../utils/eslint-utils/static-value.ts";
import { reportAtLineZero } from "../../utils/ts-utils/nodes.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { query } from "../../../model/lint/ast.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import {
  LiteralValueKind,
  OBJECT_FLAGS_MAPPED,
  SYMBOL_FLAGS_OPTIONAL,
  TYPE_FLAGS_ANY,
  TYPE_FLAGS_CONDITIONAL,
  TYPE_FLAGS_ES_SYMBOL,
  TYPE_FLAGS_INDEXED_ACCESS,
  TYPE_FLAGS_NEVER,
  TYPE_FLAGS_NON_PRIMITIVE,
  TYPE_FLAGS_NULL,
  TYPE_FLAGS_NUMBER_LIKE,
  TYPE_FLAGS_OBJECT,
  TYPE_FLAGS_STRING_LIKE,
  TYPE_FLAGS_SUBSTITUTION,
  TYPE_FLAGS_TYPE_PARAMETER,
  TYPE_FLAGS_TYPE_VARIABLE,
  TYPE_FLAGS_UNDEFINED,
  TYPE_FLAGS_UNIQUE_ES_SYMBOL,
  TYPE_FLAGS_UNKNOWN,
  TYPE_FLAGS_VOID,
  type TypeFlags,
  TypePredicateKind,
} from "../../../sema/check/services/vocabulary.ts";
import { BinOp, ExprTag, MappedModifier, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow conditionals where the type is always truthy or always falsy. */
export class NoUnnecessaryCondition implements Value {
  constructor(
    readonly allowConstantLoopConditions: AllowConstantLoopConditions,
    readonly allowRuleToRunWithoutStrictNullChecksIKnowWhatIAmDoing: boolean,
    readonly checkTypePredicates: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("no-unnecessary-condition", Kind.Suggestion)
      .getHasSuggestions()
      .withPresets(PRESETS_STRICT_TYPE_CHECKED)
      .getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return CONDITIONS.finish();
  }

  checkIfLoopIsNecessaryConditional(test: Expr, cx: Pinned<Cx<NoUnnecessaryCondition, State>>): void {
    const allowConstantLoopConditions = this.allowConstantLoopConditions;
    let isAllowed: boolean;
    switch (allowConstantLoopConditions) {
      case AllowConstantLoopConditions.OnlyAllowedLiterals: {
        const kind = test.kind();
        if (kind.kind === ExprKindTag.True || kind.kind === ExprKindTag.False) {
          isAllowed = true;
        } else if (kind.kind === ExprKindTag.Number) {
          const value = kind.value;
          isAllowed = value === 0 || value === 1;
        } else {
          isAllowed = false;
        }
        break;
      }
      case AllowConstantLoopConditions.Always:
        isAllowed = isTrueLiteralType(getConstrainedTypeAtLocation(test));
        break;
      default:
        isAllowed = false;
        break;
    }
    if (!isAllowed) checkNode(test, cx);
  }

  static checkTypePredicate(node: Expr, cx: Pinned<Cx<NoUnnecessaryCondition, State>>): void {
    const truthinessAssertedArgument = findTruthinessAssertedArgument(node);
    if (truthinessAssertedArgument !== null) checkNode(truthinessAssertedArgument, cx);
    const typeGuardAssertedArgument = findTypeGuardAssertedArgument(node);
    if (typeGuardAssertedArgument === null) return;
    const typeOfArgument = getConstrainedTypeAtLocation(typeGuardAssertedArgument.argument);
    const assertedType = typeGuardAssertedArgument.ty;
    // `any` is assignable to everything. Beyond that, the two types have to be equivalent, or the asserted type has
    // to be a union that the argument's type is a subtype of. A structural subtype whose other members are optional
    // in the asserted type is no reason to report.
    // tsgolint: the argument's type is the asserted type itself.
    const isAlreadyType = cx.base.file.language.isOxlint
      ? typeOfArgument.eq2(assertedType)
      : !typeOfArgument.hasFlags(TYPE_FLAGS_ANY | TYPE_FLAGS_UNKNOWN) &&
        typeOfArgument.isAssignableTo(assertedType) &&
        (assertedType.isAssignableTo(typeOfArgument) || assertedType.isUnion());
    if (isAlreadyType) {
      const gone = pinned(
        cx
          .report(typeGuardAssertedArgument.argument, TYPE_GUARD_ALREADY_IS_TYPE)
          .data("typeGuardOrAssertionFunction", typeGuardAssertedArgument.asserts ? "assertion function" : "type guard")
          .labelsWith(labels => {
            const value = tsgolintTypeName(typeOfArgument);
            const predicate = tsgolintTypeName(assertedType);
            labels.first_2(`Type ${value} already satisfies predicate type ${predicate}`);
            labels.push(typeGuardAssertedArgument.argument, "");
          }),
      );
      gone.drop();
    }
  }

  checkCallExpression(node: Expr, cx: Pinned<Cx<NoUnnecessaryCondition, State>>): void {
    const self = this;
    if (self.checkTypePredicates) NoUnnecessaryCondition.checkTypePredicate(node, cx);
    // In something like `arr.filter(x => condition)`, `condition` is checked.
    if (!isArrayMethodCallWithPredicate(node)) return;
    const call = node.asCall();
    const callback = call !== null ? call.args().first(Expr) : null;
    if (callback === null) return;
    // tsgolint 7.0 uses the function's return type, even for an inline function.
    if (cx.base.file.language.isOxlint) {
      self.tsgolintCheckPredicateFunction(callback, cx);
      // Not callable: `any`
      return;
    }
    const kind = callback.kind();
    if (kind.kind === ExprKindTag.Fn) {
      const function_ = kind.value;
      const body = function_.body();
      switch (body.kind) {
        case FnBodyKind.Expr: {
          const body2 = body.value;
          // `() => something`
          checkNode(body2, cx);
          return;
        }
        case FnBodyKind.Block: {
          const statements = body.value;
          // `() => { return something; }`
          if (statements.getLen(Stmt) === 1) {
            const stmt = statements.first(Stmt);
            const stmtKind = stmt !== null ? stmt.kind() : null;
            if (stmtKind !== null && stmtKind.kind === StmtKindTag.Return && stmtKind.value !== null) {
              const argument = stmtKind.value;
              checkNode(argument, cx);
              return;
            }
          }
          break;
        }
        case FnBodyKind.None:
          break;
      }
    }
    // Otherwise check the type of the function as a whole.
    const signatures = pinned(getCallSignaturesOfType(getConstrainedTypeAtLocation(callback)));
    if (signatures.length === 0) return;
    const firstReturnType = signatures.length > 0 ? getConstraintInfo(signatures.room[0].getReturnType()).constraintType : null;
    let hasFalsyReturnTypes: boolean = false;
    let hasTruthyReturnTypes: boolean = false;
    for (const signature of signatures.all()) {
      const constraintType = getConstraintInfo(signature.getReturnType()).constraintType;
      if (constraintType === null) return;
      if (isTypeAnyType(constraintType) || isTypeUnknownType(constraintType) || constraintType.isUnresolved()) return;
      const more = isPossiblyFalsy(constraintType);
      hasFalsyReturnTypes ||= more;
      const more2 = isPossiblyTruthy(constraintType);
      hasTruthyReturnTypes ||= more2;
      if (hasFalsyReturnTypes && hasTruthyReturnTypes) return;
    }
    NoUnnecessaryCondition.reportPredicateFunction(callback, !hasFalsyReturnTypes, firstReturnType, cx);
  }

  /** Reports an array method's callback, whose return type `returnType` is always truthy or always falsy. */
  static reportPredicateFunction(
    callback: Expr,
    isTruthy: boolean,
    returnType: Type | null,
    cx: Pinned<Cx<NoUnnecessaryCondition, State>>,
  ): void {
    // For an inline function, oxlint points at the body, as it does for a condition.
    const kind = callback.kind();
    let body: Span | null;
    if (kind.kind === ExprKindTag.Fn && cx.base.file.language.isOxlint) {
      const function_ = kind.value;
      const body2 = function_.body();
      if (body2.kind === FnBodyKind.Expr) body = body2.value.outerSpan();
      else body = function_.bodySpan();
    } else {
      body = null;
    }
    let reportSpan: Span;
    let message: Message;
    if (body !== null && isTruthy) {
      const body2 = body;
      reportSpan = body2;
      message = ALWAYS_TRUTHY;
    } else if (body !== null && !isTruthy) {
      const body2 = body;
      reportSpan = body2;
      message = ALWAYS_FALSY;
    } else if (body === null && isTruthy) {
      reportSpan = callback.span();
      message = ALWAYS_TRUTHY_FUNC;
    } else {
      reportSpan = callback.span();
      message = ALWAYS_FALSY_FUNC;
    }
    const reportSpan2 = reportSpan;
    const gone = pinned(
      cx.report(reportSpan2, message).labelsWith(labels => {
        const kind = callback.kind();
        let isLiteral: boolean = false;
        if (kind.kind === ExprKindTag.Fn) {
          const function_ = kind.value;
          const body = function_.body();
          if (body.kind === FnBodyKind.Expr && tsgolintIsSelfExplanatory(body.value)) isLiteral = true;
        }
        if (!isLiteral && returnType !== null) {
          labels.first_2(`Return type: ${tsgolintTypeName(returnType)}`);
          labels.push(reportSpan2, "");
          return;
        }
      }),
    );
    gone.drop();
  }

  /** tsgolint's `checkPredicateFunction`: checks each of the callback's call signatures separately. */
  tsgolintCheckPredicateFunction(callback: Expr, cx: Pinned<Cx<NoUnnecessaryCondition, State>>): void {
    const iterator = pinned(getConstrainedTypeAtLocation(callback).getCallSignatures().intoIter());
    for (let signature = iterator.next(); signature !== null; signature = iterator.next()) {
      // A type guard for the type its parameter already has.
      if (this.checkTypePredicates) {
        const typePredicate = signature.getTypePredicate();
        if (typePredicate !== null && typePredicate.data.kind === TypePredicateKind.Identifier) {
          const parameterIndex = typePredicate.parameterIndex();
          const parameter = parameterIndex !== null ? signature.parameters().get(parameterIndex) : null;
          if (parameter !== null) {
            const predicateType = typePredicate.ty();
            if (predicateType !== null && parameter.getType().isAssignableTo(predicateType)) {
              // It points at the parameter if this file declares it.
              const declaration = parameter.valueDeclaration();
              const reportSpan = declaration !== null && declaration.isInLintedFile() ? declaration.span() : callback.outerSpan();
              const gone = pinned(
                cx
                  .report(reportSpan, TYPE_GUARD_ALREADY_IS_TYPE)
                  .data("typeGuardOrAssertionFunction", "type guard")
                  .labelsWith(labels => {
                    const value = tsgolintTypeName(parameter.getType());
                    const predicate = tsgolintTypeName(predicateType);
                    labels.first_2(`Type ${value} already satisfies predicate type ${predicate}`);
                    labels.push(reportSpan, "");
                  }),
              );
              gone.drop();
              return;
            }
          }
        }
      }
      const returnType = signature.getReturnType();
      const returnType2 = getConstraintOfTypeParameter(returnType) ?? returnType;
      const [isTruthy, isFalsy]: [boolean, boolean] = tsgolintCheckTypeCondition(returnType2);
      if (isTruthy || isFalsy) NoUnnecessaryCondition.reportPredicateFunction(callback, isTruthy, returnType2, cx);
    }
  }

  static checkAssignmentExpression(node: Expr, cx: Pinned<Cx<NoUnnecessaryCondition, State>>): void {
    // `a ||= b` is `a || (a = b)`.
    const kind = node.kind();
    if (kind.kind === ExprKindTag.Assign && kind.op !== 255 && ((kind.op as BinOp) === BinOp.And || (kind.op as BinOp) === BinOp.Or)) {
      checkNode(kind.target, cx);
      return;
    }
    if (kind.kind === ExprKindTag.Assign && kind.op !== 255 && (kind.op as BinOp) === BinOp.Nullish) {
      checkNodeForNullish(kind.target, true, cx);
    }
  }

  static checkBinaryExpression(node: Expr, cx: Pinned<Cx<NoUnnecessaryCondition, State>>): void {
    const kind = node.kind();
    if (kind.kind !== ExprKindTag.Binary) return;
    const { op, left, right } = kind;
    switch (op) {
      case BinOp.Lt:
      case BinOp.Gt:
      case BinOp.Le:
      case BinOp.Ge:
      case BinOp.EqEq:
      case BinOp.EqEqEq:
      case BinOp.NotEq:
      case BinOp.NotEqEq:
        checkIfBoolExpressionIsNecessaryConditional(node, left, right, op, cx);
        return;
      case BinOp.Nullish:
        checkNodeForNullish(left, false, cx);
        return;
      case BinOp.And:
      case BinOp.Or:
        // Only the left side, because the right side doesn't have to be a condition at all. It's checked if the
        // whole expression is used as one.
        checkNode(left, cx);
        return;
      default:
        return;
    }
  }

  static new(options: Lasting<Json[]>): NoUnnecessaryCondition {
    const options2 = optionsObject(options, 0);
    const bool2 = objectBool(options2, "allowConstantLoopConditions");
    const str2 = objectStr(options2, "allowConstantLoopConditions");
    const allowConstantLoopConditions =
      (bool2 !== null && bool2) || (str2 !== null && str2 === "always")
        ? AllowConstantLoopConditions.Always
        : str2 !== null && str2 === "only-allowed-literals"
          ? AllowConstantLoopConditions.OnlyAllowedLiterals
          : AllowConstantLoopConditions.Never;
    return new NoUnnecessaryCondition(
      allowConstantLoopConditions,
      objectBoolOr(options2, "allowRuleToRunWithoutStrictNullChecksIKnowWhatIAmDoing", false),
      objectBoolOr(options2, "checkTypePredicates", false),
    );
  }

  narrow(file: File): On {
    const compilerOptions = typesCompilerOptions(file);
    if (
      !isStrictCompilerOptionEnabled(compilerOptions, CompilerOption.StrictNullChecks) &&
      !this.allowRuleToRunWithoutStrictNullChecksIKnowWhatIAmDoing
    )
      return CONDITIONS.finish();
    return CONDITIONS.copy();
  }

  start(file: File): State | null {
    const compilerOptions = typesCompilerOptions(file);
    const flags = new State(
      isStrictCompilerOptionEnabled(compilerOptions, CompilerOption.StrictNullChecks),
      isCompilerOptionEnabled(compilerOptions, CompilerOption.NoUncheckedIndexedAccess),
      /* onlyUsedForTruthiness */ AncestorMemo.default(),
      /* isAssertionArgumentChecked */ file.language.isOxlint && this.checkTypePredicates,
    );
    return flags;
  }

  enter(node: Node, cx: Pinned<Cx<NoUnnecessaryCondition, State>>): void {
    switch (node.kind) {
      case NodeKind.Expr: {
        const node2 = node.value;
        this.onExpr(node2, cx);
        return;
      }
      case NodeKind.Stmt: {
        const node2 = node.value;
        this.onStmt(node2, cx);
        return;
      }
      case NodeKind.Case: {
        const node2 = node.value;
        this.onCase(node2, cx);
        return;
      }
      default:
        return;
    }
  }

  onExpr(node: Expr, cx: Pinned<Cx<NoUnnecessaryCondition, State>>): void {
    switch (node.tag()) {
      case ExprTag.Assign:
        NoUnnecessaryCondition.checkAssignmentExpression(node, cx);
        return;
      case ExprTag.Binary:
        NoUnnecessaryCondition.checkBinaryExpression(node, cx);
        return;
      case ExprTag.Call:
        this.checkCallExpression(node, cx);
        checkOptionalChain(node, cx);
        return;
      case ExprTag.Dot:
      case ExprTag.Index:
        checkOptionalChain(node, cx);
        return;
      case ExprTag.Cond: {
        const kind = node.kind();
        if (kind.kind === ExprKindTag.Cond) {
          checkNode(kind.test, cx);
          return;
        }
        return;
      }
      default:
        return;
    }
  }

  onStmt(node: Stmt, cx: Pinned<Cx<NoUnnecessaryCondition, State>>): void {
    const kind = node.kind();
    if (kind.kind === StmtKindTag.If) {
      checkNode(kind.test, cx);
      return;
    }
    if (kind.kind === StmtKindTag.DoWhile || kind.kind === StmtKindTag.While || (kind.kind === StmtKindTag.For && kind.test !== null)) {
      const test =
        kind.kind === StmtKindTag.DoWhile
          ? getTestOfStmtKind(kind)
          : kind.kind === StmtKindTag.While
            ? getTestOfStmtKind(kind)
            : kind.kind === StmtKindTag.For && kind.test !== null
              ? getTestOfStmtKind_2(kind)!
              : unreachable();
      this.checkIfLoopIsNecessaryConditional(test, cx);
    }
  }

  onCase(node: Case, cx: Pinned<Cx<NoUnnecessaryCondition, State>>): void {
    const test = node.test();
    if (test !== null) {
      const parent = node.parent();
      if (parent.kind === NodeKind.Stmt) {
        const parent2 = parent.value;
        const kind = parent2.kind();
        if (kind.kind === StmtKindTag.Switch) {
          const discriminant = kind.expr;
          checkIfBoolExpressionIsNecessaryConditional(test, discriminant, test, BinOp.EqEqEq, cx);
        }
      }
    }
  }

  finish(cx: Pinned<Cx<NoUnnecessaryCondition, State>>): void {
    reportAtLineZero(cx, NO_STRICT_NULL_CHECK);
  }
}

const enum AllowConstantLoopConditions {
  Always,
  Never,
  OnlyAllowedLiterals,
}

export class State implements Value {
  constructor(
    /** The compiler options the rule depends on. */
    readonly isStrictNullChecks: boolean,
    readonly isNoUncheckedIndexedAccess: boolean,
    /** `isOnlyUsedForTruthiness` */
    readonly onlyUsedForTruthiness: Pinned<AncestorMemo<boolean>>,
    /** True if tsgolint's `isAssertionArgument` applies, which it only checks with `checkTypePredicates`. */
    readonly isAssertionArgumentChecked: boolean,
  ) {}
}

/**
 * Nodes with a condition are visited in source order, outer node first, as upstream does. It matters because a
 * condition nested in another one can be reported twice at the same location.
 */
const CONDITIONS: Pinned<On> = On.new()
  .withExprs([ExprTag.Dot, ExprTag.Index])
  .withEnter(
    nodeTagsStmts(nodeTagsExprs(NODE_TAGS_CASE, [ExprTag.Assign, ExprTag.Binary, ExprTag.Call, ExprTag.Cond]), [
      StmtTag.If,
      StmtTag.DoWhile,
      StmtTag.For,
      StmtTag.While,
    ]),
  );

const ALWAYS_FALSY: Message = Message.new("alwaysFalsy", "Unnecessary conditional, value is always falsy.");

const ALWAYS_FALSY_FUNC: Message = Message.new("alwaysFalsyFunc", "This callback should return a conditional, but return is always falsy.");

const ALWAYS_NULLISH: Message = Message.new(
  "alwaysNullish",
  "Unnecessary conditional, left-hand side of `??` operator is always `null` or `undefined`.",
);

const ALWAYS_TRUTHY: Message = Message.new("alwaysTruthy", "Unnecessary conditional, value is always truthy.");

const ALWAYS_TRUTHY_FUNC: Message = Message.new(
  "alwaysTruthyFunc",
  "This callback should return a conditional, but return is always truthy.",
);

const COMPARISON_BETWEEN_LITERAL_TYPES: Message = Message.new(
  "comparisonBetweenLiteralTypes",
  "Unnecessary conditional, comparison is always {{trueOrFalse}}, since `{{left}} {{operator}} {{right}}` is {{trueOrFalse}}.",
);

const NEVER: Message = Message.new("never", "Unnecessary conditional, value is `never`.");

const NEVER_NULLISH: Message = Message.new(
  "neverNullish",
  "Unnecessary conditional, expected left-hand side of `??` operator to be possibly null or undefined.",
);

const NEVER_OPTIONAL_CHAIN: Message = Message.new("neverOptionalChain", "Unnecessary optional chain on a non-nullish value.");

const NO_OVERLAP_BOOLEAN_EXPRESSION: Message = Message.new(
  "noOverlapBooleanExpression",
  "Unnecessary conditional, the types have no overlap.",
);

const NO_STRICT_NULL_CHECK: Message = Message.new(
  "noStrictNullCheck",
  "This rule requires the `strictNullChecks` compiler option to be turned on to function correctly.",
);

const SUGGEST_REMOVE_OPTIONAL_CHAIN: Message = Message.new("suggestRemoveOptionalChain", "Remove unnecessary optional chain");

const TYPE_GUARD_ALREADY_IS_TYPE: Message = Message.new(
  "typeGuardAlreadyIsType",
  "Unnecessary conditional, expression already has the type being checked by the {{typeGuardOrAssertionFunction}}.",
);

const NULLISH_FLAG: TypeFlags = TYPE_FLAGS_UNDEFINED | TYPE_FLAGS_NULL;

const NULLISH_OR_VOID_FLAG: TypeFlags = NULLISH_FLAG | TYPE_FLAGS_VOID;

const ANY_UNKNOWN_OR_TYPE_VARIABLE_FLAG: TypeFlags =
  TYPE_FLAGS_ANY | TYPE_FLAGS_UNKNOWN | TYPE_FLAGS_TYPE_PARAMETER | TYPE_FLAGS_TYPE_VARIABLE;

function isNullishType(ty: Type): boolean {
  return ty.hasFlags(NULLISH_FLAG);
}

function isAlwaysNullish(ty: Type): boolean {
  // tsgolint's `isAlwaysNullishType` checks the type's own flags, so `void` qualifies and a union doesn't.
  if (ty.file.language.isOxlint) return ty.hasFlags(NULLISH_OR_VOID_FLAG);
  const iterator = pinned(unionConstituents(ty).iter());
  let found: boolean = true;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (!isNullishType(next)) {
      found = false;
      break;
    }
  }
  return found;
}

/** Unlike `isNullableType`, this doesn't count `any` and `unknown`. */
function isPossiblyNullish(ty: Type): boolean {
  const iterator = pinned(unionConstituents(ty).iter());
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (next.hasFlags(NULLISH_OR_VOID_FLAG)) {
      found = true;
      break;
    }
  }
  return found;
}

function isPossiblyNonNullish(ty: Type): boolean {
  const iterator = pinned(unionConstituents(ty).iter());
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (!next.hasFlags(NULLISH_OR_VOID_FLAG)) {
      found = true;
      break;
    }
  }
  return found;
}

function toStaticValue(ty: Type): StaticValue | null {
  if (isBooleanLiteralType(ty)) return { kind: StaticValueKind.Bool, value: isTrueLiteralType(ty) };
  const flags = ty.flags();
  if (flags === TYPE_FLAGS_UNDEFINED) return { kind: StaticValueKind.Undefined };
  if (flags === TYPE_FLAGS_NULL) return { kind: StaticValueKind.Null };
  if (!ty.isLiteral()) return null;
  const valueOfLiteralType = getValueOfLiteralType(ty);
  if (valueOfLiteralType === null) return null;
  let staticValue: StaticValue;
  switch (valueOfLiteralType.kind) {
    case LiteralValueKind.String:
      staticValue = staticValueString_U8s(valueOfLiteralType.value);
      break;
    case LiteralValueKind.Number:
      staticValue = { kind: StaticValueKind.Number, value: valueOfLiteralType.value };
      break;
    case LiteralValueKind.BigInt: {
      const negative = valueOfLiteralType.negative;
      const base10 = valueOfLiteralType.base10;
      if (!isUtf8(base10)) return null;
      const value = parseI128(latin1(base10), 10);
      if (value === null) return null;
      staticValue = { kind: StaticValueKind.BigInt, value: negative ? value.neg() : value };
      break;
    }
  }
  return staticValue;
}

/** `null` if a `bigint` in a string is too long to compare. */
function booleanComparison(left: StaticValue, operator: BinOp, right: StaticValue): boolean | null {
  switch (operator) {
    case BinOp.NotEq: {
      const looseEquals = staticValueJsLooseEquals(left, right);
      if (looseEquals === null) return null;
      return !looseEquals;
    }
    case BinOp.NotEqEq: {
      const strictEquals = staticValueJsStrictEquals(left, right);
      if (strictEquals === null) return null;
      return !strictEquals;
    }
    case BinOp.EqEq: {
      const looseEquals = staticValueJsLooseEquals(left, right);
      if (looseEquals === null) return null;
      return looseEquals;
    }
    case BinOp.EqEqEq: {
      const strictEquals = staticValueJsStrictEquals(left, right);
      if (strictEquals === null) return null;
      return strictEquals;
    }
    case BinOp.Lt: {
      const compare = staticValueJsCompare(left, right);
      if (compare === undefined) return null;
      return compare === -1;
    }
    case BinOp.Le: {
      const compare = staticValueJsCompare(left, right);
      if (compare === undefined) return null;
      if (compare !== null && (compare < 0 || compare === 0)) return true;
      return false;
    }
    case BinOp.Gt: {
      const compare = staticValueJsCompare(left, right);
      if (compare === undefined) return null;
      return compare === 1;
    }
    case BinOp.Ge: {
      const compare = staticValueJsCompare(left, right);
      if (compare === undefined) return null;
      if (compare !== null && (compare > 0 || compare === 0)) return true;
      return false;
    }
    default:
      return null;
  }
}

/** The same for two `bigint` literal types, one of which is too long for a `StaticValue`. */
function bigIntComparison(left: Type, operator: BinOp, right: Type): boolean | null {
  const valueOfLiteralType = getValueOfLiteralType(left);
  if (valueOfLiteralType === null) return null;
  const literalValue = getValueOfLiteralType(right);
  if (literalValue === null) return null;
  if (!(valueOfLiteralType.kind === LiteralValueKind.BigInt && literalValue.kind === LiteralValueKind.BigInt)) return null;
  const isLeftNegative = valueOfLiteralType.negative;
  const valueOfLiteralTypeLeft = valueOfLiteralType.base10;
  const isRightNegative = literalValue.negative;
  const literalValueRight = literalValue.base10;
  const order = orderOf(valueOfLiteralTypeLeft.length, literalValueRight.length);
  const magnitudes = order !== 0 ? order : orderOfBytes(valueOfLiteralTypeLeft, literalValueRight);
  const ordering =
    !isLeftNegative && !isRightNegative
      ? magnitudes
      : isLeftNegative && isRightNegative
        ? 0 - magnitudes
        : isLeftNegative && !isRightNegative
          ? -1
          : 1;
  switch (operator) {
    case BinOp.EqEq:
    case BinOp.EqEqEq:
      return ordering === 0;
    case BinOp.NotEq:
    case BinOp.NotEqEq:
      return ordering !== 0;
    case BinOp.Lt:
      return ordering < 0;
    case BinOp.Le:
      return ordering <= 0;
    case BinOp.Gt:
      return ordering > 0;
    case BinOp.Ge:
      return ordering >= 0;
    default:
      return null;
  }
}

function isOnlyUsedForTruthiness(node: Expr, known: Pinned<AncestorMemo<boolean>>, isAssertionArgumentChecked: boolean): boolean {
  const decide = (node: Node, parent: Node): boolean | null => {
    if (node.kind === NodeKind.Expr && !node.value.withJsdocCast().eq2(node.value)) return false;
    if (parent.kind === NodeKind.Expr) {
      const parent2 = parent.value;
      const kind = parent2.kind();
      switch (kind.kind) {
        case ExprKindTag.Cond:
          return nodeEq({ kind: NodeKind.Expr, value: kind.test }, node);
        case ExprKindTag.Binary:
          if (kind.op === BinOp.And) {
            if (nodeEq({ kind: NodeKind.Expr, value: kind.left }, node)) return true;
          }
          if (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish) return null;
          break;
        case ExprKindTag.Unary:
          return kind.op === UnOp.Not;
        case ExprKindTag.Call:
          if (isAssertionArgumentChecked) {
            // tsgolint: the argument that the called function `asserts`.
            const truthinessAssertedArgument = findTruthinessAssertedArgument(parent2);
            return truthinessAssertedArgument !== null && nodeEq({ kind: NodeKind.Expr, value: truthinessAssertedArgument }, node);
          }
          break;
      }
      return false;
    }
    if (parent.kind === NodeKind.Stmt) {
      const parent2 = parent.value;
      const kind = parent2.kind();
      if (kind.kind === StmtKindTag.DoWhile || kind.kind === StmtKindTag.If || kind.kind === StmtKindTag.While) {
        return nodeEq({ kind: NodeKind.Expr, value: kind.test }, node);
      }
      if (kind.kind === StmtKindTag.For) {
        const test = kind.test;
        return test !== null && nodeEq({ kind: NodeKind.Expr, value: test }, node);
      }
      return false;
    }
    return false;
  };
  return known.find({ kind: NodeKind.Expr, value: node }, decide) ?? false;
}

/**
 * `node` is any expression as ESLint sees it. A whole optional chain is a `ChainExpression` there, which isn't a
 * `MemberExpression`.
 */
function isArrayIndexExpression(node: Expr): boolean {
  const kind = node.kind();
  if (kind.kind !== ExprKindTag.Index) return false;
  const { obj, index } = kind;
  // For ESLint it's a `ChainExpression`, for tsgolint the access itself.
  if (node.isChainRoot() && !node.file.language.isOxlint) return false;
  // For tsgolint only an index written as a number.
  const isLiteralIndex = node.file.language.isOxlint ? index.tag() === ExprTag.Number : isLiteral(index);
  const parts = unionConstituents(getConstrainedTypeAtLocation(obj));
  // A literal index into a tuple has a sound type.
  const iterator = pinned(parts.iter());
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (next.isArrayType()) {
      found = true;
      break;
    }
  }
  if (found) return true;
  if (isLiteralIndex) return false;
  const partsIterator = pinned(parts.iter());
  let holds: boolean = false;
  for (let next = partsIterator.next(); next !== null; next = partsIterator.next()) {
    if (next.isTupleType()) {
      holds = true;
      break;
    }
  }
  return holds;
}

/** A conditional is always necessary if it involves `any`, `unknown` or a naked type variable. */
function isConditionalAlwaysNecessary(ty: Type): boolean {
  const iterator = pinned(unionConstituents(ty).iter());
  let found: boolean = false;
  for (let part = iterator.next(); part !== null; part = iterator.next()) {
    if (isTypeAnyType(part) || isTypeUnknownType(part) || part.hasFlags(TYPE_FLAGS_TYPE_VARIABLE) || part.isUnresolved()) {
      found = true;
      break;
    }
  }
  return found;
}

/** `String(type.value)` of a string or a number literal type. */
function propertyNameOfLiteralType(ty: Type): Cow<Bytes, Pinned<Buf>> | null {
  if (!ty.isStringLiteral() && !ty.isNumberLiteral()) return null;
  const literalValue = ty.value();
  if (literalValue === null) return null;
  switch (literalValue.kind) {
    case LiteralValueKind.String:
      return { kind: CowKind.Borrowed, value: literalValue.value };
    case LiteralValueKind.Number:
      return staticValueToJsString({ kind: StaticValueKind.Number, value: literalValue.value });
    case LiteralValueKind.BigInt:
      return null;
  }
}

function isNullablePropertyType(objType: Type, propertyType: Type): boolean {
  if (propertyType.isUnion()) {
    const iterator = pinned(propertyType.types().iter());
    let found: boolean = false;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (isNullablePropertyType(objType, next)) {
        found = true;
        break;
      }
    }
    return found;
  }
  const name = propertyNameOfLiteralType(propertyType);
  if (name !== null) {
    const propType = getTypeOfPropertyOfName(objType, cowDeref_U8s(name), null);
    if (propType !== null) {
      // tsgolint's `isNullishType`: a property that's `any` or `unknown` doesn't count.
      if (objType.file.language.isOxlint) return isPossiblyNullish(propType);
      return isNullableType(propType);
    }
  }
  const typeName = pinned(getTypeName(propertyType));
  const file = objType.file;
  const infos = query(file, q => q.indexInfosOfType(objType.id));
  return infos.some(x => {
    const buffer = pinned(getTypeName(IndexInfo.new(file, x).keyType()));
    return isSame(buffer.bytes(), typeName.bytes());
  });
}

/** `node` is a member access. */
function isNullableMemberExpression(node: Expr): boolean {
  const kind = node.kind();
  if (kind.kind === ExprKindTag.Index) {
    const { obj, index } = kind;
    return isNullablePropertyType(obj.ty(), index.ty());
  }
  if (kind.kind === ExprKindTag.Dot) {
    const { obj, name } = kind;
    // The name as written, which for `this.#prop` is the symbol's name.
    const propertyName = slice(node.file, name.span());
    const self = obj.ty().getProperties();
    const file = self.file;
    const all = self.ids;
    let found: TsSymbol | null = null;
    for (const item of all) {
      const item2 = TsSymbol.new(file, item);
      if (isSame(item2.getName(), propertyName)) {
        found = item2;
        break;
      }
    }
    return found !== null && found.hasFlags(SYMBOL_FLAGS_OPTIONAL);
  }
  return false;
}

/** `checker.getIndexTypeOfType(type, keyType)`: the type an index signature gives for a key of `keyType`. */
function getIndexTypeOfType(objectType: Type, keyType: Type): Type | null {
  if (keyType.hasFlags(TYPE_FLAGS_NUMBER_LIKE)) {
    const numberIndexType = objectType.getNumberIndexType();
    if (numberIndexType !== null) return numberIndexType;
  }
  if (keyType.hasFlags(TYPE_FLAGS_STRING_LIKE | TYPE_FLAGS_NUMBER_LIKE)) return objectType.getStringIndexType();
  return null;
}

/**
 * tsgolint's `getNullishCoalescingType`, minus its narrowing: true if the target `node` of `??=` is read through an
 * index signature. With `noUncheckedIndexedAccess` that read can be `undefined`, which a target's type doesn't
 * include.
 */
function tsgolintReadsIndexSignature(node: Expr): boolean {
  const kind = node.kind();
  if (kind.kind === ExprKindTag.Dot) {
    const { obj, name } = kind;
    const propertyName = slice(node.file, name.span());
    if (!!startsWithText(propertyName, "#")) return false;
    const baseType = getResolvedType(obj);
    if (baseType !== null) {
      if (baseType.getProperty(propertyName) !== null) return false;
      const file = baseType.file;
      const infos = query(file, q => q.indexInfosOfType(baseType.id));
      const baseTypeFile = baseType.file;
      const infos2 = query(baseTypeFile, q => q.indexInfosOfType(baseType.id));
      return 0 < infos2.length;
    }
    return false;
  }
  if (kind.kind === ExprKindTag.Index) {
    const { obj, index } = kind;
    const baseType = getResolvedType(obj);
    const keyType = getResolvedType(index);
    if (!(baseType !== null && keyType !== null)) return false;
    const iterator = pinned(unionConstituents(keyType).iter());
    let found: boolean = false;
    for (let keyType = iterator.next(); keyType !== null; keyType = iterator.next()) {
      const cow = propertyNameOfLiteralType(keyType);
      const isProperty = cow !== null && baseType.getProperty(cowDeref_U8s(cow)) !== null;
      if (!isProperty && getIndexTypeOfType(baseType, keyType) !== null) {
        found = true;
        break;
      }
    }
    return found;
  }
  return false;
}

/**
 * True if `node` is `object[key]`, every possible key is known and names a property, and one of these properties may
 * be something other than `null` and `undefined`.
 */
function hasPossiblyNonNullishComputedMemberProperty(node: Expr): boolean {
  const kind = node.kind();
  if (kind.kind !== ExprKindTag.Index) return false;
  const { obj, index } = kind;
  if (node.isChainRoot()) return false;
  const objectType = getConstrainedTypeAtLocation(obj);
  let isPossiblyNonNullishProperty: boolean = false;
  const iterator = pinned(unionConstituents(getConstrainedTypeAtLocation(index)).intoIter());
  for (let keyType = iterator.next(); keyType !== null; keyType = iterator.next()) {
    const cow = propertyNameOfLiteralType(keyType);
    const selectedType = cow !== null ? getTypeOfPropertyOfName(objectType, cowDeref_U8s(cow), null) : null;
    // tsgolint's `hasPossiblyNonNullishIndexedRead` also reads through an index signature.
    const selectedType2 = selectedType === null && node.file.language.isOxlint ? getIndexTypeOfType(objectType, keyType) : selectedType;
    if (selectedType2 === null) return false;
    const more = isPossiblyNonNullish(selectedType2);
    isPossiblyNonNullishProperty ||= more;
  }
  return isPossiblyNonNullishProperty;
}

/**
 * Searches an optional chain for an optional access to an array element, which "infects" the types of the rest: in
 * `[{ x: { y: "z" } }][n]?.x?.y` the second `?.` looks unnecessary.
 *
 * `node` is a call or a member access, whether or not it's the whole chain.
 */
function optionChainContainsOptionArrayIndex(node: Expr): boolean {
  for (;;) {
    const kind = node.kind();
    let lhsNode: Expr;
    if (kind.kind === ExprKindTag.Call) lhsNode = kind.value.callee();
    else if (kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index) lhsNode = kind.obj;
    else return false;
    if (node.isOptional() && isArrayIndexExpression(lhsNode)) return true;
    if (lhsNode.isChainRoot()) return false;
    node = lhsNode;
  }
}

/**
 * tsgolint 7.0 only replaces a type parameter with its constraint. An unresolved conditional type such as `Awaited<T>`
 * stays as it is, and nothing is reported for it.
 */
function tsgolintIsUndecided(e: Expr): boolean {
  if (!e.file.language.isOxlint) return false;
  const iterator = pinned(unionConstituents(e.ty()).iter());
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (next.hasFlags(TYPE_FLAGS_CONDITIONAL | TYPE_FLAGS_SUBSTITUTION)) {
      found = true;
      break;
    }
  }
  return found;
}

/**
 * tsgolint's `resolveIndexedAccessType`: `T[K]` becomes the property its single key names, or the index signature's
 * type.
 */
function tsgolintResolveIndexedAccessType(ty: Type): Type {
  const structure = ty.structure();
  if (structure.kind !== TypeStructureKind.IndexedAccess) return ty;
  const { objectType, indexType } = structure;
  const objectType2 = objectType.getBaseConstraintOfType() ?? objectType;
  const indexType2 = indexType.getBaseConstraintOfType() ?? indexType;
  const name = propertyNameOfLiteralType(indexType2);
  if (name !== null) {
    const propertyType = objectType2.getTypeOfProperty(cowDeref_U8s(name));
    if (propertyType !== null) return propertyType;
  }
  const flags = TYPE_FLAGS_STRING_LIKE;
  const iterator = pinned(unionConstituents(indexType2).iter());
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (next.hasFlags(flags)) {
      found = true;
      break;
    }
  }
  if (found) {
    const stringIndexType = objectType2.getStringIndexType();
    if (stringIndexType !== null) return stringIndexType;
  }
  const flags2 = TYPE_FLAGS_NUMBER_LIKE;
  const iterator2 = pinned(unionConstituents(indexType2).iter());
  let holds: boolean = false;
  for (let next = iterator2.next(); next !== null; next = iterator2.next()) {
    if (next.hasFlags(flags2)) {
      holds = true;
      break;
    }
  }
  if (holds) {
    const numberIndexType = objectType2.getNumberIndexType();
    if (numberIndexType !== null) return numberIndexType;
  }
  return ty;
}

/**
 * Returns the type to check: typescript-eslint's `getConstrainedTypeAtLocation`, or tsgolint's `getResolvedType`,
 * which only replaces a type parameter with its constraint, not other type variables. `null` for one without a
 * constraint.
 */
function getResolvedType(e: Expr): Type | null {
  if (!e.file.language.isOxlint) return getConstrainedTypeAtLocation(e);
  const ty = getConstraintInfo(e.ty()).constraintType;
  return ty !== null ? tsgolintResolveIndexedAccessType(ty) : null;
}

/**
 * tsgolint's `checkTypeCondition`: returns whether the type is always truthy, and whether it's always falsy. `never`
 * is falsy. A type it has no case for is neither: a template literal type, an enum with computed members, `T[K]`.
 */
function tsgolintCheckTypeCondition(ty: Type): [boolean, boolean] {
  const flags = ty.flags();
  if ((flags & TYPE_FLAGS_NEVER) !== 0) return [false, true];
  if ((flags & TYPE_FLAGS_INDEXED_ACCESS) !== 0) return [false, false];
  if (ty.isUnion()) {
    let isTruthy: boolean = true;
    let isFalsy: boolean = true;
    const iterator = pinned(ty.types().intoIter());
    for (let part = iterator.next(); part !== null; part = iterator.next()) {
      const [isPartTruthy, isPartFalsy]: [boolean, boolean] = tsgolintCheckTypeCondition(part);
      isTruthy &&= isPartTruthy;
      isFalsy &&= isPartFalsy;
    }
    return [isTruthy, isFalsy];
  }
  if (ty.isIntersection()) {
    let isTruthy: boolean = true;
    const iterator = pinned(ty.types().intoIter());
    for (let part = iterator.next(); part !== null; part = iterator.next()) {
      const [isPartTruthy, isPartFalsy]: [boolean, boolean] = tsgolintCheckTypeCondition(part);
      if (isPartFalsy) return [false, true];
      isTruthy &&= isPartTruthy;
    }
    return [isTruthy, false];
  }
  if ((flags & NULLISH_OR_VOID_FLAG) !== 0) return [false, true];
  const alwaysTruthy = TYPE_FLAGS_OBJECT | TYPE_FLAGS_NON_PRIMITIVE | TYPE_FLAGS_ES_SYMBOL | TYPE_FLAGS_UNIQUE_ES_SYMBOL;
  if ((flags & alwaysTruthy) !== 0) return [true, false];
  if (isBooleanLiteralType(ty)) {
    const isTrue = isTrueLiteralType(ty);
    return [isTrue, !isTrue];
  }
  const literalValue = ty.value();
  let isTruthy: boolean;
  if (literalValue !== null && literalValue.kind === LiteralValueKind.String) {
    isTruthy = literalValue.value.length !== 0;
  } else if (literalValue !== null && literalValue.kind === LiteralValueKind.Number) {
    const value = literalValue.value;
    isTruthy = value !== 0 && rawEquals(value, value);
  } else if (literalValue !== null && literalValue.kind === LiteralValueKind.BigInt) {
    const base10 = literalValue.base10;
    isTruthy = !isText(base10, "0");
  } else {
    return [false, false];
  }
  return [isTruthy, !isTruthy];
}

/** tsgolint's `isComparable`: an intersection is comparable if all its parts are, and an unresolved type always is. */
function tsgolintIsComparable(ty: Type, flags: TypeFlags): boolean {
  if (ty.hasFlags((flags | TYPE_FLAGS_CONDITIONAL | TYPE_FLAGS_SUBSTITUTION) >>> 0)) return true;
  if (ty.isUnion()) {
    const iterator = pinned(ty.types().iter());
    let found: boolean = false;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (tsgolintIsComparable(next, flags)) {
        found = true;
        break;
      }
    }
    return found;
  }
  if (!ty.isIntersection()) return false;
  const iterator = pinned(ty.types().iter());
  let found: boolean = true;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (!tsgolintIsComparable(next, flags)) {
      found = false;
      break;
    }
  }
  return found;
}

/**
 * tsgolint's `getPropertyTypeFromBase` for the access `propAccess` to `name`: the property's declared type, or the
 * type a `string` index signature gives. `null` if it can't find a type, as for a mapped type without the property.
 */
function tsgolintGetPropertyTypeFromBase(baseType: Type, propAccess: Expr, name: Bytes, isNoUncheckedIndexedAccess: boolean): Type | null {
  const apparentType = baseType.getApparentType();
  const propertyType = baseType.getTypeOfProperty(name) ?? apparentType.getTypeOfProperty(name);
  if (propertyType !== null) return propertyType;
  const stringIndexType = baseType.getStringIndexType() ?? apparentType.getStringIndexType();
  if (stringIndexType !== null) return !isNoUncheckedIndexedAccess ? stringIndexType : null;
  if (stringIndexType === null && (baseType.objectFlags() & OBJECT_FLAGS_MAPPED) !== 0) return null;
  return propAccess.ty();
}

/** tsgolint's `getTypeFromCallProperty` for `f().b`: `b` on the first non-nullish part of `f`'s return type. */
function tsgolintGetTypeFromCallProperty(call: Expr, propAccess: Expr, name: Bytes, isNoUncheckedIndexedAccess: boolean): Type | null {
  const signature = call.resolvedSignature();
  const returnType = signature !== null ? signature.getReturnType() : call.ty();
  const iterator = pinned(unionConstituents(returnType).iter());
  let baseType: Type | null = null;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (!next.hasFlags(NULLISH_OR_VOID_FLAG)) {
      baseType = next;
      break;
    }
  }
  if (baseType === null) return null;
  return tsgolintGetPropertyTypeFromBase(baseType, propAccess, name, isNoUncheckedIndexedAccess);
}

/** Reports `expression` if its type is always truthy or always falsy. */
function checkNode(expression: Expr, cx: Pinned<Cx<NoUnnecessaryCondition, State>>): void {
  let node = expression;
  let expression2: Expr;
  let isUnaryNotArgument: boolean;
  for (;;) {
    const expression = node.withJsdocCast();
    let expression3 = expression;
    let isUnaryNotArgument2: boolean = false;
    for (;;) {
      // The left side has already been checked as the left side of a logical expression. The right side is only a
      // condition if the whole expression is one. `??` is different: `nullBool ?? true` is common, so the whole
      // expression's type is checked.
      const kind = expression3.kind();
      if (!(kind.kind === ExprKindTag.Unary && kind.op === UnOp.Not)) break;
      expression3 = kind.operand.withJsdocCast();
      isUnaryNotArgument2 = !isUnaryNotArgument2;
    }
    // An array element's type doesn't reflect that the index may be out of bounds.
    if (!cx.state.isNoUncheckedIndexedAccess && isArrayIndexExpression(expression3)) return;
    const kind = expression3.kind();
    if (!(kind.kind === ExprKindTag.Binary && (kind.op === BinOp.And || kind.op === BinOp.Or))) {
      expression2 = expression3;
      isUnaryNotArgument = isUnaryNotArgument2;
      break;
    }
    const right = kind.right;
    const { isAssertionArgumentChecked, onlyUsedForTruthiness: known } = cx.state;
    if (!isOnlyUsedForTruthiness(expression3, known, isAssertionArgumentChecked)) return;
    node = right;
  }
  const ty = getResolvedType(expression2);
  if (ty === null) return;
  if (isConditionalAlwaysNecessary(ty)) return;
  const isOxlint = cx.base.file.language.isOxlint;
  let isTruthy: boolean;
  let isFalsy: boolean;
  if (isOxlint) {
    const checkTypeCondition = tsgolintCheckTypeCondition(ty);
    isTruthy = checkTypeCondition[0];
    isFalsy = checkTypeCondition[1];
  } else {
    isTruthy = !isPossiblyFalsy(ty);
    isFalsy = !isPossiblyTruthy(ty);
  }
  let message: Message;
  if (isTypeFlagSet(ty, TYPE_FLAGS_NEVER)) {
    message = NEVER;
  } else if (isFalsy) {
    if (isUnaryNotArgument) message = ALWAYS_TRUTHY;
    else message = ALWAYS_FALSY;
  } else if (isTruthy) {
    if (isUnaryNotArgument) message = ALWAYS_FALSY;
    else message = ALWAYS_TRUTHY;
  } else {
    return;
  }
  // oxlint points at the expression whose type it is: the `a` in `!a`. tsgolint doesn't print a literal's type.
  const isLiteral = tsgolintIsSelfExplanatory(expression2);
  const gone = pinned(
    cx
      .report(isOxlint && !isLiteral ? expression2 : node, message)
      .commentsApplyAt(node)
      .labelsWith(labels => {
        if (!isLiteral) {
          labels.first_2(`Type: ${tsgolintTypeName(ty)}`);
          labels.push(node.outerSpan(), "");
          return;
        }
      }),
  );
  gone.drop();
}

/** tsgolint's `typeNameForDiagnostic`: at most 120 characters. */
function tsgolintTypeName(ty: Type): string {
  "use inline";
  return tsgolintTruncated(ty.toText().bytes());
}

/** tsgolint's `truncateTypeNameForDiagnostic` */
function tsgolintTruncated(text: Bytes): string {
  let count = 0;
  for (let next: usize = 0; next < text.length;) {
    next = next + charInBytes(text, next)[1];
    count++;
  }
  if (count > 120) {
    const all = pinned(new Vec<u32>());
    let count2 = 0;
    for (let next: usize = 0; next < text.length;) {
      if (count2 >= 117) break;
      const found = charInBytes(text, next);
      next = next + found[1];
      count2++;
      all.push(found[0]);
    }
    for (let next: usize = 0; next < "...".length;) {
      const found = charIn("...", next);
      next = next + found[1];
      all.push(found[0]);
    }
    return textOf(all.all());
  }
  return textOf(vecOf(chars(latin1(text))).all());
}

/** If two parts of a union print the same, prints each text once. tsgolint lists what each key of `a?.[k]` gives. */
function tsgolintDistinctTypeNames(ty: Type): string {
  const iterator = pinned(unionConstituents(ty).iter());
  const names = pinned(new Vec<Pinned<Buf>>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) names.push(next.toText());
  const count = names.length;
  const seen = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
  names.retain(it => seen.insert(it.clone()));
  if (names.length === count) return tsgolintTypeName(ty);
  const buf = pinned(new Buf());
  let isFirst = true;
  for (const name of names.all()) {
    if (!isFirst) buf.addShort(0x207c20n, 3);
    isFirst = false;
    buf.add(name.bytes());
  }
  return tsgolintTruncated(buf.bytes());
}

/** tsgolint's `isSelfExplanatoryLiteral`: it doesn't print the type of these. */
function tsgolintIsSelfExplanatory(e: Expr): boolean {
  switch (e.tag()) {
    case ExprTag.True:
    case ExprTag.False:
    case ExprTag.Null:
    case ExprTag.Number:
    case ExprTag.BigInt:
    case ExprTag.String:
      return true;
  }
  const kind = e.kind();
  return kind.kind === ExprKindTag.Template && kind.value.getExprs().isEmpty(Expr);
}

function checkNodeForNullish(node: Expr, isAssignmentTarget: boolean, cx: Pinned<Cx<NoUnnecessaryCondition, State>>): void {
  const node2 = node.withJsdocCast();
  const ty = getResolvedType(node2);
  if (ty === null) return;
  if (isTypeFlagSet(ty, ANY_UNKNOWN_OR_TYPE_VARIABLE_FLAG)) return;
  if (isAssignmentTarget && cx.state.isNoUncheckedIndexedAccess && cx.base.file.language.isOxlint && tsgolintReadsIndexSignature(node2))
    return;
  const isChainExpression = node2.isChainRoot();
  let message: Message;
  if (isTypeFlagSet(ty, TYPE_FLAGS_NEVER)) {
    message = NEVER;
  } else if (!isPossiblyNullish(ty) && ((isChainExpression && !cx.base.file.language.isOxlint) || !isNullableMemberExpression(node2))) {
    // For tsgolint `a?.[b]` is an access like `a[b]`.
    // An array element's type doesn't reflect that the index may be out of bounds.
    const holds =
      !cx.state.isNoUncheckedIndexedAccess &&
      (isArrayIndexExpression(node2) ||
        (isChainExpression && node2.kind().kind !== ExprKindTag.NonNull && optionChainContainsOptionArrayIndex(node2)));
    if (holds) return;
    message = NEVER_NULLISH;
  } else if (isAlwaysNullish(ty) && !hasPossiblyNonNullishComputedMemberProperty(node2)) {
    message = ALWAYS_NULLISH;
  } else {
    return;
  }
  const gone = pinned(
    cx.report(node2, message).labelsWith(labels => {
      if (!tsgolintIsSelfExplanatory(node2)) {
        labels.first_2(`Type: ${tsgolintTypeName(ty)}`);
        labels.push(node2, "");
        return;
      }
    }),
  );
  gone.drop();
}

/** The span of the operator after `left`. `switch (left) { case node: }` has none, so it's `node`. */
function operatorSpan(node: Expr, given: [Expr, Expr], operator: BinOp): Span {
  const [left, right] = given;
  if (node.eq2(right)) return node.outerSpan();
  const start = skipTrivia(left.file.hir.text, left.outerSpan().end);
  return Span.new(start, (start + (binOpText(operator).length >>> 0)) >>> 0);
}

/**
 * Reports a comparison of two literal types, and a comparison with `null` or `undefined` of something that can't be
 * that, which TypeScript doesn't report: https://github.com/microsoft/TypeScript/issues/37160
 */
function checkIfBoolExpressionIsNecessaryConditional(
  node: Expr,
  left: Expr,
  right: Expr,
  operator: BinOp,
  cx: Pinned<Cx<NoUnnecessaryCondition, State>>,
): void {
  if (tsgolintIsUndecided(left) || tsgolintIsUndecided(right)) return;
  const leftType = getResolvedType(left);
  const rightType = getResolvedType(right);
  if (!(leftType !== null && rightType !== null)) return;
  const left2 = toStaticValue(leftType);
  const right2 = toStaticValue(rightType);
  const conditionIsTrue =
    left2 !== null && right2 !== null ? booleanComparison(left2, operator, right2) : bigIntComparison(leftType, operator, rightType);
  if (conditionIsTrue !== null) {
    // oxlint points at the left operand, which for a `case` is the `switch`'s discriminant.
    const reportSpan = cx.base.file.language.isOxlint ? left.outerSpan() : node.span();
    const gone = pinned(
      cx
        .report(reportSpan, COMPARISON_BETWEEN_LITERAL_TYPES)
        .commentsApplyAt(operatorSpan(node, [left, right], operator))
        .data<Pinned<Buf>>("left", leftType.toText())
        .data("operator", binOpText(operator))
        .data<Pinned<Buf>>("right", rightType.toText())
        .data("trueOrFalse", conditionIsTrue ? "true" : "false")
        .labelsWith(labels => {
          labels.first_2(`Type: ${tsgolintTypeName(leftType)}`);
          labels.push_2(right.outerSpan(), `Type: ${tsgolintTypeName(rightType)}`);
          labels.push(operatorSpan(node, [left, right], operator), "");
        }),
    );
    gone.drop();
    return;
  }
  if (!cx.state.isStrictNullChecks) return;
  const isComparable = (ty: Type, flag: TypeFlags): boolean => {
    // `any`, `unknown` and a naked type parameter can be compared with anything.
    let flag2: TypeFlags = (flag | ANY_UNKNOWN_OR_TYPE_VARIABLE_FLAG) >>> 0;
    if (operator === BinOp.EqEq || operator === BinOp.NotEq) flag2 = (flag2 | NULLISH_OR_VOID_FLAG) >>> 0;
    if (cx.base.file.language.isOxlint) return tsgolintIsComparable(ty, flag2);
    return isTypeFlagSet(ty, flag2);
  };
  const undefinedOrVoid = TYPE_FLAGS_UNDEFINED | TYPE_FLAGS_VOID;
  const leftFlags = leftType.flags();
  const rightFlags = rightType.flags();
  if (
    (leftFlags === TYPE_FLAGS_UNDEFINED && !isComparable(rightType, undefinedOrVoid)) ||
    (rightFlags === TYPE_FLAGS_UNDEFINED && !isComparable(leftType, undefinedOrVoid)) ||
    (leftFlags === TYPE_FLAGS_NULL && !isComparable(rightType, TYPE_FLAGS_NULL)) ||
    (rightFlags === TYPE_FLAGS_NULL && !isComparable(leftType, TYPE_FLAGS_NULL))
  ) {
    // tsgolint 7.0's first label starts where the token before the left operand ends.
    const operand = left.outerSpan();
    const start = endOfTokenBefore(cx.base.file, operand.start);
    const reportSpan = cx.base.file.language.isOxlint ? Span.new(start, operand.end) : node.span();
    const gone = pinned(
      cx
        .report(reportSpan, NO_OVERLAP_BOOLEAN_EXPRESSION)
        .commentsApplyAt(operatorSpan(node, [left, right], operator))
        .labelsWith(labels => {
          // The second label does the same.
          const operand = right.outerSpan();
          const operand2 = Span.new(endOfTokenBefore(cx.base.file, operand.start), operand.end);
          labels.first_2(`Type: ${tsgolintTypeName(leftType)}`);
          labels.push_2(operand2, `Type: ${tsgolintTypeName(rightType)}`);
          labels.push(operatorSpan(node, [left, right], operator), "");
        }),
    );
    gone.drop();
  }
}

/** The `property` of a `MemberExpression` that is an `Identifier`. */
const enum PropertyKind {
  Name,
  Computed,
}
type Property =
  { readonly kind: PropertyKind.Name; readonly value: Ident } | { readonly kind: PropertyKind.Computed; readonly value: Expr };

/**
 * True if the member access `node` can only be `null` or `undefined` because its object can: the `foo?.bar` of a
 * `{ bar: { baz: string } } | null`.
 */
function isMemberExpressionNullableOriginFromObject(node: Expr, cx: Pinned<Cx<NoUnnecessaryCondition, State>>): boolean {
  const kind = node.kind();
  let object: Expr;
  let property: Property;
  if (kind.kind === ExprKindTag.Dot && !startsWithText(slice(node.file, kind.name.span()), "#")) {
    const { obj, name } = kind;
    // tsgolint 7.0 looks at every index: `a?.["b"]`.
    object = obj;
    property = { kind: PropertyKind.Name, value: name };
  } else if (kind.kind === ExprKindTag.Index && (kind.index.kind().kind === ExprKindTag.Ident || node.file.language.isOxlint)) {
    const { obj, index } = kind;
    object = obj;
    property = { kind: PropertyKind.Computed, value: index };
  } else {
    return false;
  }
  const prevType = getConstrainedTypeAtLocation(object);
  if (!prevType.isUnion()) return false;
  const iterator = pinned(prevType.types().iter());
  let found: boolean = false;
  for (;;) {
    const ty = iterator.next();
    if (ty === null) break;
    let holds: boolean;
    if (property.kind === PropertyKind.Computed) {
      const index = property.value;
      holds = isNullablePropertyType(ty, getConstrainedTypeAtLocation(index));
    } else {
      const name = property.value;
      const propType = getTypeOfPropertyOfName(ty, name.bytes(), null);
      if (propType !== null) {
        holds = isNullableType(propType);
      } else {
        const file = ty.file;
        const infos = query(file, q => q.indexInfosOfType(ty.id));
        holds = infos.some(x => {
          const info = IndexInfo.new(file, x);
          const buffer = pinned(getTypeName(info.keyType()));
          return isText(buffer.bytes(), "string") && (cx.state.isNoUncheckedIndexedAccess || isNullableType(info.ty()));
        });
      }
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return !found && isNullableType(prevType);
}

function isCallExpressionNullableOriginFromCallee(callee: Expr): boolean {
  const prevType = getConstrainedTypeAtLocation(callee);
  if (!prevType.isUnion()) return false;
  const iterator = pinned(prevType.types().iter());
  let found: boolean = false;
  for (let ty = iterator.next(); ty !== null; ty = iterator.next()) {
    const callSignatures = pinned(ty.getCallSignatures().iter());
    let holds: boolean = false;
    for (let next = callSignatures.next(); next !== null; next = callSignatures.next()) {
      if (isNullableType(next.getReturnType())) {
        holds = true;
        break;
      }
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return !found && isNullableType(prevType);
}

function isOptionableExpression(node: Expr, cx: Pinned<Cx<NoUnnecessaryCondition, State>>): boolean {
  const ty = getResolvedType(node);
  if (ty === null) return true;
  if (isConditionalAlwaysNecessary(ty)) return true;
  if (!isNullableType(ty)) return false;
  const kind = node.kind();
  const holds = node.isChainRoot()
    ? true
    : kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index
      ? !isMemberExpressionNullableOriginFromObject(node, cx)
      : kind.kind === ExprKindTag.Call
        ? !isCallExpressionNullableOriginFromCallee(kind.value.callee())
        : true;
  return holds;
}

/** `a[b]`, not `a?.[b]`, unless it's a tuple element at an index written as a number. */
function tsgolintIsUnguardedElementAccess(e: Expr): boolean {
  const kind = e.kind();
  if (kind.kind === ExprKindTag.Index) {
    const { obj, index } = kind;
    return !e.isOptional() && !(index.tag() === ExprTag.Number && getConstrainedTypeAtLocation(obj).isTupleType());
  }
  return false;
}

/**
 * True for what tsgolint ignores: `e` is such an access, or `e` ends with an optional step and there's such an access
 * before it.
 */
function tsgolintHasUnguardedElementAccess(e: Expr): boolean {
  if (tsgolintIsUnguardedElementAccess(e)) return true;
  let at = e;
  while (e.isOptional()) {
    if (tsgolintIsUnguardedElementAccess(at)) return true;
    const kind = at.kind();
    if (kind.kind === ExprKindTag.Index || kind.kind === ExprKindTag.Dot) at = kind.obj;
    else if (kind.kind === ExprKindTag.Call) at = kind.value.callee();
    else break;
  }
  return false;
}

function checkOptionalChain(node: Expr, cx: Pinned<Cx<NoUnnecessaryCondition, State>>): void {
  // Only this step of the chain matters.
  if (!node.isOptional()) return;
  const kind = node.kind();
  let nodeToCheck: Expr;
  let fix: string;
  switch (kind.kind) {
    case ExprKindTag.Dot:
      nodeToCheck = kind.obj;
      fix = ".";
      break;
    case ExprKindTag.Index:
      nodeToCheck = kind.obj;
      fix = "";
      break;
    case ExprKindTag.Call:
      nodeToCheck = kind.value.callee();
      fix = "";
      break;
    default:
      // It finds no type for `f().b` if `b` isn't a property of `f`'s return type, and reports nothing.
      return;
  }
  const nodeToCheck2 = nodeToCheck;
  const fix2 = fix;
  // An array element's type doesn't reflect that the index may be out of bounds.
  if (
    !cx.state.isNoUncheckedIndexedAccess &&
    (cx.base.file.language.isOxlint ? tsgolintHasUnguardedElementAccess(nodeToCheck2) : optionChainContainsOptionArrayIndex(node))
  )
    return;
  if (isOptionableExpression(nodeToCheck2, cx)) return;
  const isNoUncheckedIndexedAccess = cx.state.isNoUncheckedIndexedAccess;
  // `f()?.a`: tsgolint 7.0 uses `f`'s first signature, whichever one is called.
  if (cx.base.file.language.isOxlint) {
    const kind = nodeToCheck2.kind();
    const isPropertyOfCall = kind.kind === ExprKindTag.Dot && kind.obj.tag() === ExprTag.Call;
    const kind2 = nodeToCheck2.kind();
    let type2: Type | null;
    switch (kind2.kind) {
      case ExprKindTag.Dot: {
        const { obj, name } = kind2;
        if (nodeToCheck2.isOptional()) {
          // The type tsgolint 7.0 uses, where it differs.
          // `a?.b?.c`: `b`'s declared type, whatever is known about `a?.b` here.
          const baseType = getConstrainedTypeAtLocation(obj).getNonNullableType();
          const name2 = name.bytes();
          const propertyType = tsgolintGetPropertyTypeFromBase(baseType, nodeToCheck2, name2, isNoUncheckedIndexedAccess);
          if (propertyType !== null) {
            type2 = propertyType;
          } else {
            const structure = baseType.structure();
            const isOptional = structure.kind === TypeStructureKind.Mapped && structure.optional === MappedModifier.Add;
            const isMappedTypeWithoutOptional =
              !isNoUncheckedIndexedAccess && (baseType.objectFlags() & OBJECT_FLAGS_MAPPED) !== 0 && !isOptional;
            type2 = isMappedTypeWithoutOptional ? nodeToCheck2.ty().getNonNullableType() : nodeToCheck2.ty();
          }
          break;
        }
        const { obj: obj2, name: name2 } = kind2;
        if (obj2.tag() === ExprTag.Call) {
          type2 = tsgolintGetTypeFromCallProperty(obj2, nodeToCheck2, name2.bytes(), isNoUncheckedIndexedAccess);
          break;
        }
        type2 = getConstrainedTypeAtLocation(nodeToCheck2);
        break;
      }
      case ExprKindTag.Index: {
        const index = kind2.index;
        if (nodeToCheck2.isOptional()) {
          const iterator = pinned(unionConstituents(index.ty()).iter());
          let found: boolean = true;
          for (let part = iterator.next(); part !== null; part = iterator.next()) {
            if (!part.isStringLiteral()) {
              found = false;
              break;
            }
          }
          type2 = !found ? nodeToCheck2.ty() : null;
          break;
        }
        if (kind2.obj.tag() === ExprTag.Call) {
          type2 = nodeToCheck2.ty();
          break;
        }
        type2 = getConstrainedTypeAtLocation(nodeToCheck2);
        break;
      }
      default:
        type2 = null;
    }
    if (type2 !== null) {
      const ty = type2;
      if (isNullableType(ty)) return;
    }
    if (type2 === null && isPropertyOfCall) return;
  }
  if (cx.base.file.language.isOxlint) {
    const kind = nodeToCheck2.kind();
    if (kind.kind === ExprKindTag.Call) {
      const call = kind.value;
      const iterator = pinned(unionConstituents(getConstrainedTypeAtLocation(call.callee())).iter());
      let found: boolean = false;
      for (let part = iterator.next(); part !== null; part = iterator.next()) {
        const list = pinned(getCallSignaturesOfType(part));
        if (list.length > 0 && isPossiblyNullish(list.room[0].getReturnType())) {
          found = true;
          break;
        }
      }
      if (found) return;
    }
  }
  const start = skipTrivia(cx.base.file.hir.text, nodeToCheck2.outerSpan().end);
  const questionDotOperator = Span.new(start, (start + 2) >>> 0);
  if (!isText(slice(cx.base.file, questionDotOperator), "?.")) return;
  // oxlint points at the expression before the `?.`.
  const reportSpan = cx.base.file.language.isOxlint ? nodeToCheck2.outerSpan() : questionDotOperator;
  const gone = pinned(
    cx
      .report(reportSpan, NEVER_OPTIONAL_CHAIN)
      .commentsApplyAt(questionDotOperator)
      .labelsWith(labels => {
        // The type it uses, without the `undefined` from a `?.` further left.
        const kind = nodeToCheck2.kind();
        let type2: Type | null;
        switch (kind.kind) {
          case ExprKindTag.Dot: {
            const { obj, name } = kind;
            if (nodeToCheck2.isOptional()) {
              const baseType = getConstrainedTypeAtLocation(obj).getNonNullableType();
              const name2 = name.bytes();
              const propertyType = tsgolintGetPropertyTypeFromBase(baseType, nodeToCheck2, name2, isNoUncheckedIndexedAccess);
              if (propertyType !== null) {
                type2 = propertyType;
              } else {
                const structure = baseType.structure();
                const isOptional = structure.kind === TypeStructureKind.Mapped && structure.optional === MappedModifier.Add;
                // A mapped type without `?` doesn't add `undefined`, so the only one in the type here comes from the
                // `?.`.
                const isMappedTypeWithoutOptional =
                  !isNoUncheckedIndexedAccess && (baseType.objectFlags() & OBJECT_FLAGS_MAPPED) !== 0 && !isOptional;
                type2 = isMappedTypeWithoutOptional ? nodeToCheck2.ty().getNonNullableType() : nodeToCheck2.ty();
              }
              break;
            }
            const { obj: obj2, name: name2 } = kind;
            if (obj2.tag() === ExprTag.Call) {
              // `a?.b().c?.d`: `c`'s declared type in `b`'s return type.
              type2 = tsgolintGetTypeFromCallProperty(obj2, nodeToCheck2, name2.bytes(), isNoUncheckedIndexedAccess);
              break;
            }
            type2 = getConstrainedTypeAtLocation(nodeToCheck2);
            break;
          }
          case ExprKindTag.Index: {
            const index = kind.index;
            if (nodeToCheck2.isOptional()) {
              // `a?.[b]?.c`: it only looks up what `a?.[b]` gives if `b`'s type consists of string literals.
              const iterator = pinned(unionConstituents(index.ty()).iter());
              let found: boolean = true;
              for (let part = iterator.next(); part !== null; part = iterator.next()) {
                if (!part.isStringLiteral()) {
                  found = false;
                  break;
                }
              }
              type2 = !found ? nodeToCheck2.ty() : null;
              break;
            }
            if (kind.obj.tag() === ExprTag.Call) {
              // `a?.b()[0]?.d`: the type at the location, including the `undefined` from the `?.` further left.
              type2 = nodeToCheck2.ty();
              break;
            }
            // `a?.b.c?.d`: including the `undefined` from the `?.` further left.
            type2 = getConstrainedTypeAtLocation(nodeToCheck2);
            break;
          }
          default:
            type2 = null;
        }
        const ty = type2 ?? getConstrainedTypeAtLocation(nodeToCheck2);
        labels.first_2(`Type: ${tsgolintDistinctTypeNames(ty.getNonNullableType())}`);
        labels.push(questionDotOperator, "");
      })
      .suggest(SUGGEST_REMOVE_OPTIONAL_CHAIN, fixer => pinned(fixerReplace(fixer, questionDotOperator, fix2))),
  );
  gone.drop();
}
