"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, isSame, isText } from "../../../../rust/bytes.ts";
import { USIZE_MAX, holdsFor, isSomeAnd } from "../../../../rust/core.ts";
import { Pulled, Vec, isSameList, mappedList, partitionPoint, pinned, vecOf } from "../../../../rust/vec.ts";
import { bitOf, letters, subarray } from "dough";
import { OfBytes4 } from "../../../common/manuals.ts";
import { FnBodyKind, Modifier, Prop } from "../../ast/decl.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import { nodeAncestors, nodeEnclosingFunction, nodeEq, nodeFile } from "../../ast/node.ts";
import { PatTag } from "../../ast/pat.ts";
import { StmtKindTag } from "../../ast/stmt.ts";
import { TypeNode, TypeTag } from "../../ast/ty.ts";
import { type Node as WalkNode, NodeKind, walkNode } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerInsertBefore, fixerRemove, fixerReplace } from "../../fix.ts";
import { objectBoolOr, objectStrings, optionsObject } from "../../options.ts";
import { Fixable, Kind as LintRuleKind, Message, Meta, On, PRESETS_RECOMMENDED_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { nodeScope } from "../../semantic/index.ts";
import { Span } from "../../span.ts";
import { TokenKind, type TokensToken, tokenAfter, tokensAfter, tokensBefore } from "../../tokens/index.ts";
import { IdSet } from "../../types/id-set.ts";
import { typesCompilerOptions, typesGetVoidType } from "../../types/index.ts";
import { TsNode } from "../../types/node.ts";
import type { Signature } from "../../types/signature.ts";
import { TsSymbol } from "../../types/symbol.ts";
import {
  CompilerOption,
  isBooleanLiteralType,
  isCompilerOptionEnabled,
  isPropertyReadonlyInType,
  isStrictCompilerOptionEnabled,
  isTypeParameter,
  isTypeReference,
  unionConstituents,
} from "../../types/tsutils.ts";
import type { Type, TypeIter } from "../../types/ty.ts";
import { getConstraintOfTypeParameter } from "../../types/utils/get-constraint-info.ts";
import { getContextualType } from "../../types/utils/get-contextual-type.ts";
import { getConstrainedTypeAtLocation, getDeclaration } from "../../types/utils/index.ts";
import { isNullableType } from "../../types/utils/predicates.ts";
import { isTypeFlagSet } from "../../types/utils/type-flag-utils.ts";
import { isMemberExpression } from "../../utils/ast-utils.ts";
import {
  isStartOfArrowFunctionBodyNeedingParentheses,
  isStartOfExpressionStatementNeedingParentheses,
} from "../../utils/ts-utils/statement-start.ts";
import { init, isSafeToRecurse } from "../../../model/core/util.ts";
import { query } from "../../../model/lint/ast.ts";
import "../../../model/rustc-hash.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import {
  TYPE_FLAGS_ANY,
  TYPE_FLAGS_CONDITIONAL,
  TYPE_FLAGS_ENUM_LIKE,
  TYPE_FLAGS_INDEX,
  TYPE_FLAGS_NEVER,
  TYPE_FLAGS_NON_PRIMITIVE,
  TYPE_FLAGS_NULL,
  TYPE_FLAGS_TYPE_VARIABLE,
  TYPE_FLAGS_UNDEFINED,
  TYPE_FLAGS_UNKNOWN,
  TYPE_FLAGS_VOID,
} from "../../../sema/check/services/vocabulary.ts";
import {
  BinOp,
  type ExprId,
  ExprTag,
  FLAGS_ABSTRACT,
  FLAGS_ACCESSOR,
  FLAGS_READONLY,
  FnKind,
  MemberKind,
  PropKind,
  UnOp,
  VarKind,
} from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind as SemaNodeKind } from "../../../sema/node.ts";

const CHECK_NON_NULL_ASSERTION_TABLE: Lasting<u32[]> = [TYPE_FLAGS_UNDEFINED, TYPE_FLAGS_NULL, TYPE_FLAGS_VOID];

/** Disallow type assertions that do not change the type of an expression. */
export class NoUnnecessaryTypeAssertion implements Value {
  constructor(
    readonly checkLiteralConstAssertions: boolean,
    readonly typesToIgnore: Pinned<Vec<Pinned<Buf>>>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("no-unnecessary-type-assertion", LintRuleKind.Suggestion)
      .withFixable(Fixable.Code)
      .withPresets(PRESETS_RECOMMENDED_TYPE_CHECKED)
      .getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.As, ExprTag.AsConst, ExprTag.NonNull]);
  }

  start(given: File): true | null {
    return true;
  }

  checkAssertion(node: Expr, cx: Pinned<Cx<NoUnnecessaryTypeAssertion>>): void {
    const assertion = asAssertion(node);
    if (assertion === null) return;
    const { expression, typeAnnotation } = assertion;
    const typeAnnotationText = typeAnnotation !== null ? typeAnnotation.text() : letters("const");
    if (this.typesToIgnore.all().some(x => isSame(x.bytes(), typeAnnotationText))) return;
    const castType = node.ty();
    const castTypeIsLiteral = isTypeLiteral(castType);
    const typeAnnotationIsConstAssertion = typeAnnotation === null;
    if (!this.checkLiteralConstAssertions && castTypeIsLiteral && typeAnnotationIsConstAssertion) return;
    let uncastType = getUncastType(expression);
    if (castType.isUnresolved() || uncastType.isUnresolved()) return;
    if (cx.base.file.language.isOxlint && assertedTypeReachesCallInArguments(expression)) return;
    // If an identifier with a conditional type has its constraint as its type, tsgolint uses the declared type.
    if (cx.base.file.language.isOxlint && uncastType.eq2(castType) && expression.tag() === ExprTag.Ident) {
      const tsSymbol = expression.tsSymbol();
      const symbolType = tsSymbol !== null ? tsSymbol.getType() : null;
      if (symbolType !== null && symbolType.hasFlags(TYPE_FLAGS_CONDITIONAL)) uncastType = symbolType;
    }
    const wouldSameTypeBeInferred = castTypeIsLiteral ? isImplicitlyNarrowedLiteralDeclaration(assertion) : !typeAnnotationIsConstAssertion;
    if (wouldSameTypeBeInferred && isTypeUnchanged(typeAnnotation, expression, uncastType, castType)) {
      if (!cx.base.file.language.isOxlint && isGenericCallWithInferredTypeArguments(expression)) {
        cx.report(node, CONTEXTUALLY_INFERRED_TYPE_ARGUMENTS).drop();
      } else {
        cx.report(node, UNNECESSARY_ASSERTION)
          .fix((fixer: File): Pinned<Vec<Pinned<Fix>>> | null => fixAssertion(fixer, assertion))
          .drop();
      }
      return;
    }
    const castIsAny = isTypeFlagSet(castType, TYPE_FLAGS_ANY) && !hasParentToSkip(node);
    const types = uncastType;
    const skipsContextualType =
      shouldSkipContextualTypeFallback(assertion, castIsAny, [types, castType]) ||
      (cx.base.file.language.isOxlint && !castIsAny && tsgolintIsNestedInArrayLiteralArgumentToGenericCall(node));
    const contextualType = skipsContextualType ? null : node.contextualType();
    if (contextualType !== null) {
      const contextualTypeIsAny = isTypeFlagSet(contextualType, TYPE_FLAGS_ANY);
      const isNullishLiteralToUnion = castType.isUnion() && (expression.tag() === ExprTag.Null || expression.isIdent("undefined"));
      const isContextuallyUnnecessary =
        !typeAnnotationIsConstAssertion &&
        !isNullishLiteralToUnion &&
        !contextualType.isUnresolved() &&
        !containsAny(uncastType) &&
        (contextualTypeIsAny ? asArgument(node) !== null && !containsAny(castType) : !containsAny(contextualType)) &&
        !hasPhantomTypeArgumentMismatch(node, uncastType, contextualType) &&
        (castIsAny || !genericsMismatch(uncastType, contextualType)) &&
        (contextualTypeIsAny || uncastType.isAssignableTo(contextualType));
      if (isContextuallyUnnecessary) {
        cx.report(node, CONTEXTUALLY_UNNECESSARY)
          .fix((fixer: File): Pinned<Vec<Pinned<Fix>>> | null => fixAssertion(fixer, assertion))
          .drop();
        return;
      }
    }
    const message = isDoubleAssertionUnnecessary(assertion, contextualType);
    if (message !== null) {
      const gone = pinned(
        cx.report(node, message).fix((fixer: File): Pinned<Fix> => {
          const originalExpr = getOriginalExpression(assertion);
          const text = originalExpr.text();
          const parent = node.parent();
          let isBodyOfArrowFunction: boolean = false;
          if (parent.kind === NodeKind.Func) {
            const func = parent.value;
            const body = func.body();
            if (body.kind === FnBodyKind.Expr && body.value.eq2(node)) isBodyOfArrowFunction = true;
          }
          if (originalExpr.tag() === ExprTag.Object && isBodyOfArrowFunction)
            return fixerReplace<Expr, Pinned<Buf>>(fixer, node, concat(letters("("), text, letters(")")));
          return fixerReplace<Expr, Bytes>(fixer, node, text);
        }),
      );
      gone.drop();
    }
  }

  checkNonNullAssertion(node: Expr, cx: Pinned<Cx<NoUnnecessaryTypeAssertion>>): void {
    const kind = node.kind();
    if (kind.kind !== ExprKindTag.NonNull) return;
    const expression = kind.value;
    // `x!!` is one node here. For ESLint it's `x!` inside another assertion, and each one is checked.
    const all = node.file.hir.nonNullEnds;
    const x = all.length === 0;
    let ends: Lasting<[ExprId, u32][]>;
    if (x) {
      ends = all;
    } else {
      const first = partitionPoint(all, 0, all.length, (it: [ExprId, u32]): boolean => it[0] < node.id);
      const count = partitionPoint(all, first, all.length, (it: [ExprId, u32]): boolean => it[0] === node.id);
      ends = subarray(all, first, first + count);
    }
    const start = node.span().start;
    const vec = pinned(new Vec<Span>());
    vec.reserve(ends.length);
    for (const end of ends) vec.push(Span.new(start, end[1]));
    let inner = vec.all();
    const left = inner;
    if (left.length > 0) inner = subarray(left, 1);
    const innermost = left.length > 0 ? left[0] : null;
    const isRun = innermost !== null;
    const outermost = node.span();
    const actualType = expression.ty();
    const isResolved = !actualType.isUnresolved();
    const constrainedType = getConstrainedTypeAtLocation(expression);
    // A type parameter's constraint can be `any`, which is nullable, while TypeScript treats the type parameter
    // itself as what it is.
    const isNullable = isNullableType(constrainedType) || isNullableType(actualType);
    // In a run, the operand type of every assertion after the first: the type of the previous one.
    const assertedType = node.ty();
    if (innermost !== null && isResolved) {
      // We don't know what an assertion accepts, so `x!` is only reported if `x` can't be null.
      if (!isNullable && !(expression.tag() === ExprTag.Ident && isPossiblyUsedBeforeAssigned(expression))) {
        cx.report(innermost, UNNECESSARY_ASSERTION)
          .fix((fixer: File): Pinned<Fix> => fixNonNullAssertion(fixer, innermost))
          .drop();
      }
      if (!isNullableType(assertedType)) {
        for (const between of inner) {
          cx.report(between, UNNECESSARY_ASSERTION)
            .fix((fixer: File): Pinned<Fix> => fixNonNullAssertion(fixer, between))
            .drop();
        }
      }
    }
    const parent = node.parent();
    if (parent.kind === NodeKind.Expr) {
      const parent2 = parent.value;
      const kind = parent2.kind();
      if (kind.kind === ExprKindTag.Assign && kind.op === 255) {
        const target = kind.target;
        if (!parent2.isAssignmentTarget()) {
          if (target.eq2(node)) {
            cx.report(node, CONTEXTUALLY_UNNECESSARY)
              .fix((fixer: File): Pinned<Fix> => fixNonNullAssertion(fixer, outermost))
              .drop();
          }
          // The assigned value isn't checked. An assertion that the assignment doesn't need can still change the
          // variable's type in the code that follows.
          return;
        }
      }
    }
    if (!isResolved) return;
    let actualType2: Type;
    let constrainedType2: Type;
    let isNullable2: boolean;
    if (isRun) {
      actualType2 = assertedType;
      constrainedType2 = assertedType;
      isNullable2 = isNullableType(assertedType);
    } else {
      actualType2 = actualType;
      constrainedType2 = constrainedType;
      isNullable2 = isNullable;
    }
    if (!isNullable2) {
      if (!isRun && expression.tag() === ExprTag.Ident && isPossiblyUsedBeforeAssigned(expression)) return;
      cx.report(node, UNNECESSARY_ASSERTION)
        .fix((fixer: File): Pinned<Fix> => fixNonNullAssertion(fixer, outermost))
        .drop();
      return;
    }
    // It's nullable. Does the receiver accept that?
    if (!constrainedType2.eq2(actualType2)) return;
    const contextualType = getContextualType(node);
    if (contextualType === null) return;
    if (isTypeFlagSet(constrainedType2, TYPE_FLAGS_UNKNOWN) && !isTypeFlagSet(contextualType, TYPE_FLAGS_UNKNOWN)) return;
    // `null` isn't assignable to `undefined`, so each of them has to be accepted.
    const isValid = CHECK_NON_NULL_ASSERTION_TABLE.every(x => !isTypeFlagSet(constrainedType2, x) || isTypeFlagSet(contextualType, x));
    if (isValid) {
      cx.report(node, CONTEXTUALLY_UNNECESSARY)
        .fix((fixer: File): Pinned<Fix> => fixNonNullAssertion(fixer, outermost))
        .drop();
    }
  }

  static new(options: Lasting<Json[]>): NoUnnecessaryTypeAssertion {
    const options2 = optionsObject(options, 0);
    const checkLiteralConstAssertions = objectBoolOr(options2, "checkLiteralConstAssertions", false);
    return new NoUnnecessaryTypeAssertion(
      checkLiteralConstAssertions,
      mappedList<string, Pinned<Buf>>(objectStrings(options2, "typesToIgnore").all(), item => Buf.ofText(item)),
    );
  }

  onExpr(expr: Expr, cx: Pinned<Cx<NoUnnecessaryTypeAssertion>>): void {
    "use inline";
    const tag = expr.tag();
    if (tag === ExprTag.As || tag === ExprTag.AsConst) {
      this.checkAssertion(expr, cx);
      return;
    }
    if (tag === ExprTag.NonNull) this.checkNonNullAssertion(expr, cx);
  }
}

const CONTEXTUALLY_INFERRED_TYPE_ARGUMENTS: Message = Message.new(
  "contextuallyInferredTypeArguments",
  "The type arguments for this generic call may be inferred from the assertion. Specify them explicitly instead.",
);

const CONTEXTUALLY_UNNECESSARY: Message = Message.new(
  "contextuallyUnnecessary",
  "This assertion is unnecessary since the receiver accepts the original type of the expression.",
);

const UNNECESSARY_ASSERTION: Message = Message.new(
  "unnecessaryAssertion",
  "This assertion is unnecessary since it does not change the type of the expression.",
);

/** `expression as T`, `<T>expression` */
class Assertion implements Value {
  constructor(
    readonly node: Expr,
    readonly expression: Expr,
    /** `null` for `const`. */
    readonly typeAnnotation: TypeNode | null,
  ) {}
}

function asAssertion(node: Expr): Assertion | null {
  const kind = node.kind();
  let expression: Expr;
  let typeAnnotation: TypeNode | null;
  if (kind.kind === ExprKindTag.As) {
    const { expr, ty } = kind;
    expression = expr;
    typeAnnotation = ty;
  } else if (kind.kind === ExprKindTag.AsConst) {
    expression = kind.value;
    typeAnnotation = null;
  } else {
    return null;
  }
  return new Assertion(node, expression, typeAnnotation);
}

/** True if the variable might be used before a value is assigned to it. */
function isPossiblyUsedBeforeAssigned(node: Expr): boolean {
  const declaration = getDeclaration(node);
  if (declaration === null) return true;
  const options = typesCompilerOptions(node.file);
  // Properties and parameters can't be used before they're defined.
  if (!isStrictCompilerOptionEnabled(options, CompilerOption.StrictNullChecks) || declaration.kind() !== SemaNodeKind.VariableDeclaration)
    return false;
  const parent = declaration.parent();
  const list = parent !== null && parent.kind() === SemaNodeKind.VariableDeclarationList ? parent : null;
  // A `var` may be used outside the block that declares it.
  if (list !== null && declaration.flags() === 0) {
    const declaratorNode = declaration.toAst();
    if (declaratorNode !== null && !hasParserContextFlags(declaratorNode)) {
      const scope = nodeScope({ kind: NodeKind.Expr, value: node });
      let parentScope = nodeScope(declaratorNode).parent();
      for (;;) {
        if (parentScope === null) break;
        if (parentScope.eq2(scope)) return true;
        parentScope = parentScope.parent();
      }
    }
  }
  if (declaration.initializer() === null && !declaration.hasExclamationToken()) {
    const typeNode = declaration.typeNode();
    if (typeNode !== null) {
      // Anything declared with `declare` is never narrowed.
      const statement = list !== null ? list.parent() : null;
      let isDeclare: boolean;
      if (statement !== null) {
        isDeclare = statement.kind() === SemaNodeKind.VariableStatement;
        if (isDeclare) {
          const children = query(statement.file, q => q.nodeChildren(statement.raw));
          isDeclare = children.some(x => TsNode.new(statement.file, statement.raw.file, x).kind() === SemaNodeKind.DeclareKeyword);
        }
      } else {
        isDeclare = false;
      }
      // The type hasn't changed since the declaration, so maybe nothing was assigned.
      if (!isDeclare && typeNode.getTypeFromTypeNode().eq2(getConstrainedTypeAtLocation(node))) return true;
    }
  }
  return false;
}

/**
 * True if TypeScript's parser sets context flags on the nodes at `node`, so that a `var`'s flags aren't
 * `NodeFlags.None`.
 */
function hasParserContextFlags(node: WalkNode): boolean {
  if (nodeFile(node).isJs) return true;
  const func = nodeEnclosingFunction(node);
  return func !== null && (func.isAsync() || func.isGenerator() || func.kind() === FnKind.StaticBlock);
}

function isTemplateLiteralWithExpressions(expression: Expr): boolean {
  const kind = expression.kind();
  if (kind.kind === ExprKindTag.Template) {
    const template = kind.value;
    if (!template.getExprs().isEmpty(Expr)) return true;
  }
  return false;
}

function isImplicitlyNarrowedLiteralDeclaration(assertion: Assertion): boolean {
  // Even in a `const` declaration a template with expressions can be widened.
  if (isTemplateLiteralWithExpressions(assertion.expression)) return false;
  const parent = assertion.node.parent();
  if (parent.kind === NodeKind.VarDecl) {
    const declarator = parent.value;
    return declarator.varKind() === VarKind.Const;
  }
  if (parent.kind === NodeKind.Member) {
    const member = parent.value;
    let holds: boolean = member.kind() === MemberKind.Property && (member.flags() & FLAGS_READONLY) !== 0 && !member.isSignature();
    if (holds) {
      if (assertion.node.file.language.isOxlint) {
        // A `PropertyDeclaration`, even with `accessor` or `abstract`, is its initializer's parent.
        holds = member.init()?.eq2(assertion.node) === true;
      } else {
        let flags: boolean = (member.flags() & (FLAGS_ACCESSOR | FLAGS_ABSTRACT)) === 0;
        if (flags) {
          const found = member.modifiers().some(Modifier, modifier => {
            const decorator = modifier.decorator();
            if (decorator === null) return false;
            return decorator.eq2(assertion.node);
          });
          flags = !found;
        }
        holds = flags;
      }
    }
    return holds;
  }
  return false;
}

/** tsgolint's `hasEnumType`. */
function tsgolintHasEnumType(ty: Type): boolean {
  if (isTypeFlagSet(ty, TYPE_FLAGS_ENUM_LIKE)) return true;
  if (!(ty.isUnion() || ty.isIntersection())) return false;
  const iterator = pinned(ty.types().iter());
  let found: boolean = false;
  for (let part = iterator.next(); part !== null; part = iterator.next()) {
    let typeFlagSet = isTypeFlagSet(part, TYPE_FLAGS_ENUM_LIKE);
    if (!typeFlagSet) {
      let isIntersection = part.isIntersection();
      if (isIntersection) {
        const iterator = pinned(part.types().iter());
        let holds: boolean = false;
        for (let next = iterator.next(); next !== null; next = iterator.next()) {
          if (isTypeFlagSet(next, TYPE_FLAGS_ENUM_LIKE)) {
            holds = true;
            break;
          }
        }
        isIntersection = holds;
      }
      typeFlagSet = isIntersection;
    }
    if (typeFlagSet) {
      found = true;
      break;
    }
  }
  return found;
}

/** tsgolint's `isReceiverOfWriteAccess`, for the assertions around `expression`: `(a as B).c.d = 1`. */
function tsgolintIsReceiverOfWriteAccess(expression: Expr): boolean {
  let current = expression;
  let isAccess: boolean = false;
  for (;;) {
    const currentParent = current.parent();
    if (currentParent.kind !== NodeKind.Expr) break;
    const parent = currentParent.value;
    const kind = parent.kind();
    matched: {
      switch (kind.kind) {
        case ExprKindTag.As:
          if (!isAccess) break matched;
          break;
        case ExprKindTag.Dot:
          if (kind.obj.eq2(current)) {
            isAccess = true;
            break matched;
          }
          break;
        case ExprKindTag.Index:
          if (kind.obj.eq2(current)) {
            isAccess = true;
            break matched;
          }
          break;
        case ExprKindTag.Assign: {
          const target = kind.target;
          return isAccess && target.eq2(current);
        }
        case ExprKindTag.Unary:
          if (kind.op === UnOp.PreInc || kind.op === UnOp.PreDec || kind.op === UnOp.PostInc || kind.op === UnOp.PostDec) return isAccess;
          break;
      }
      return false;
    }
    current = parent;
  }
  return false;
}

function isTypeUnchanged(typeAnnotation: TypeNode | null, expression: Expr, uncast: Type, cast: Type): boolean {
  if (uncast.eq2(cast)) return true;
  // tsgolint's `utils.IsTypeFlagSet` checks the type's own flags. typescript-eslint's `isTypeFlagSet` also checks a
  // union's constituents.
  const isOxlint = expression.file.language.isOxlint;
  // Extra checks in tsgolint 7.0. A numeric enum and `number` are assignable to each other but aren't the same.
  if (
    isOxlint &&
    (tsgolintHasEnumType(uncast) || tsgolintHasEnumType(cast) || (isTypeParameter(uncast) && tsgolintIsReceiverOfWriteAccess(expression)))
  )
    return false;
  if (typeAnnotation !== null && typeAnnotation.tag() === TypeTag.Intersection && containsTypeVariable(cast)) return false;
  const flags = TYPE_FLAGS_UNDEFINED;
  if (isOxlint ? uncast.hasFlags(flags) : isTypeFlagSet(uncast, flags)) {
    const flags2 = TYPE_FLAGS_UNDEFINED;
    if (
      (isOxlint ? cast.hasFlags(flags2) : isTypeFlagSet(cast, flags2)) &&
      isCompilerOptionEnabled(typesCompilerOptions(expression.file), CompilerOption.ExactOptionalPropertyTypes)
    )
      return areUnionPartsEquivalentIgnoringUndefined(uncast, cast);
  }
  if (expression.tag() !== ExprTag.Object && isConceptuallyLiteral(expression)) return false;
  const flags2 = TYPE_FLAGS_NON_PRIMITIVE;
  const holds =
    (isOxlint ? uncast.hasFlags(flags2) : isTypeFlagSet(uncast, flags2)) &&
    holdsFor(TYPE_FLAGS_NON_PRIMITIVE, flags => !(isOxlint ? cast.hasFlags(flags) : isTypeFlagSet(cast, flags)));
  if (
    holds ||
    hasIndexSignature(uncast) !== hasIndexSignature(cast) ||
    containsAny(uncast) ||
    containsAny(cast) ||
    (containsTypeVariable(cast) && !containsTypeVariable(uncast))
  )
    return false;
  const kind = expression.kind();
  if (kind.kind === ExprKindTag.Object) {
    const properties = kind.value;
    if (properties.isEmpty(Prop)) return false;
    const self = cast.getProperties();
    const file = self.file;
    if (self.ids.some(x => isTypeLiteral(TsSymbol.new(file, x).getType()))) return false;
  }
  if (cast.isIntersection() && !uncast.isIntersection()) {
    // `T & {}`, where `T` can't be `null` or `undefined`.
    const castParts = cast.types();
    // The checker's `isNullableType` goes by type facts, so `any`, `unknown` and `void` aren't nullable.
    if (!(isTypeParameter(uncast) && castParts.len() === 2 && castParts.contains(uncast))) return false;
    const iterator = pinned(castParts.iter());
    let otherPart: Type | null = null;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (!next.eq2(uncast)) {
        otherPart = next;
        break;
      }
    }
    if (!(otherPart !== null && isEmptyObjectType(otherPart) && !containsTypeVariable(otherPart))) return false;
    const constraint = uncast.getBaseConstraintOfType();
    return (
      constraint !== null && (isOxlint ? !isTypeFlagSet(constraint, TYPE_FLAGS_NULL | TYPE_FLAGS_UNDEFINED) : !isNullableType(constraint))
    );
  }
  // The properties come last, because each one is looked up in every constituent of a union.
  return haveSameTypeArguments(uncast, cast) && areMutuallyAssignable(uncast, cast) && hasSameProperties(uncast, cast);
}

function isTypeLiteral(ty: Type): boolean {
  return ty.isLiteral() || isBooleanLiteralType(ty);
}

function hasIndexSignature(ty: Type): boolean {
  const iterator = pinned(unionConstituents(ty).iter());
  let found: boolean = false;
  for (;;) {
    const next = iterator.next();
    if (next === null) break;
    const file = next.file;
    const infos = query(file, q => q.indexInfosOfType(next.id));
    const nextFile = next.file;
    const infos2 = query(nextFile, q => q.indexInfosOfType(next.id));
    if (infos2.length > 0) {
      found = true;
      break;
    }
  }
  return found;
}

function getTypeArguments(ty: Type): TypeIter {
  const aliasTypeArguments = ty.aliasTypeArguments();
  if (aliasTypeArguments.isEmpty() && isTypeReference(ty)) return ty.getTypeArguments().iter();
  return aliasTypeArguments.iter();
}

/** The types `typeContains` has visited. */
class Visited implements Value {
  constructor(
    readonly seen: Inline<Pinned<IdSet<Type>>>,
    /** The declarations of the signatures currently being examined. Only used for tsgolint. */
    readonly activeSignatures: Inline<Pinned<Vec<TsNode>>>,
  ) {}

  static default(): Visited {
    "use inline";
    return new Visited(IdSet.default(), new Vec<TsNode>(128));
  }
}

/**
 * `null` if the type is infinite. Upstream runs out of stack, which ends the walk. Continuing with the rest of each
 * level instead would take exponential time.
 */
function typeContains(ty: Type, predicate: (a: Type) => boolean, visited: Pinned<Visited>): boolean | null {
  if (!isSafeToRecurse(init())) return null;
  if (!visited.seen.insert(ty)) return false;
  if (predicate(ty)) return true;
  if (ty.isUnionOrIntersection()) {
    const iterator = pinned(ty.types().intoIter());
    for (let typeArgument = iterator.next(); typeArgument !== null; typeArgument = iterator.next()) {
      const contains = typeContains(typeArgument, predicate, visited);
      if (contains === null) return null;
      if (contains) return true;
    }
    return false;
  }
  const iterator = pinned(getTypeArguments(ty));
  for (let typeArgument = iterator.next(); typeArgument !== null; typeArgument = iterator.next()) {
    const contains = typeContains(typeArgument, predicate, visited);
    if (contains === null) return null;
    if (contains) return true;
  }
  const isOxlint = ty.file.language.isOxlint;
  const tyIterator = pinned(ty.getCallSignatures().intoIter());
  for (let signature = tyIterator.next(); signature !== null; signature = tyIterator.next()) {
    // A signature's instantiation inside that signature's own parameters or return type. tsgolint assumes that the
    // type is infinite and may contain what we're looking for. All instantiations share one declaration.
    const signatureDeclaration = signature.declaration();
    const declaration = signatureDeclaration !== null && isOxlint ? signatureDeclaration : null;
    if (declaration !== null && visited.activeSignatures.all().some(other => other.eq(declaration))) return true;
    if (declaration !== null) visited.activeSignatures.push(declaration);
    // tsgolint starts with the parameters. The order matters, because each type is only examined once.
    if (!isOxlint) {
      const contains = typeContains(signature.getReturnType(), predicate, visited);
      if (contains === null) return null;
      if (contains) return true;
    }
    const iterator = pinned(signature.parameters().intoIter());
    for (let parameter = iterator.next(); parameter !== null; parameter = iterator.next()) {
      const contains = typeContains(parameter.getType(), predicate, visited);
      if (contains === null) return null;
      if (contains) return true;
    }
    if (isOxlint) {
      const contains = typeContains(signature.getReturnType(), predicate, visited);
      if (contains === null) return null;
      if (contains) return true;
    }
    if (declaration !== null) visited.activeSignatures.length > 0 ? visited.activeSignatures.pop() : null;
  }
  return false;
}

function containsAny(ty: Type): boolean {
  const room = pinned(Visited.default());
  return typeContains(ty, t => isTypeFlagSet(t, TYPE_FLAGS_ANY), room) ?? true;
}

function containsTypeVariable(ty: Type): boolean {
  const isTypeVariableOrIndex = (t: Type): boolean => isTypeFlagSet(t, TYPE_FLAGS_TYPE_VARIABLE | TYPE_FLAGS_INDEX);
  return typeContains(ty, isTypeVariableOrIndex, pinned(Visited.default())) ?? false;
}

function hasPhantomTypeArguments(ty: Type): boolean {
  return isEmptyObjectType(ty) && getTypeArguments(ty).sizeHint()[0] > 0;
}

function hasTypeParams(signature: Signature): boolean {
  return !signature.typeParameters().isEmpty();
}

function hasGenericCallSignature(ty: Type): boolean {
  const iterator = pinned(ty.getCallSignatures().iter());
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (hasTypeParams(next)) {
      found = true;
      break;
    }
  }
  return found;
}

function genericsMismatch(uncast: Type, contextual: Type): boolean {
  const self = contextual.getProperties();
  const file = self.file;
  const all = self.ids;
  let found: boolean = false;
  for (const item of all) {
    const prop = TsSymbol.new(file, item);
    if (hasGenericCallSignature(prop.getType())) {
      const property = uncast.getProperty(prop.escapedName());
      if (property === null || !hasGenericCallSignature(property.getType())) {
        found = true;
        break;
      }
    }
  }
  return found;
}

function hasSameProperties(uncast: Type, cast: Type): boolean {
  const uncastProps = uncast.getProperties();
  const castProps = cast.getProperties();
  if (uncastProps.len() !== castProps.len()) return false;
  const file = castProps.file;
  const all = castProps.ids;
  const set = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
  for (const item of all) {
    const value = TsSymbol.new(file, item).escapedName();
    set.insert(value);
  }
  const uncastPropsFile = uncastProps.file;
  const found = uncastProps.ids.every(item => {
    const name = TsSymbol.new(uncastPropsFile, item).escapedName();
    return set.has(name) && isPropertyReadonlyInType(uncast, name) === isPropertyReadonlyInType(cast, name);
  });
  return found;
}

function haveSameTypeArguments(uncast: Type, cast: Type): boolean {
  const iterator = pinned(getTypeArguments(uncast));
  const typeArguments = pinned(getTypeArguments(cast));
  const all = pinned(new Vec<Type>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) all.push(next);
  const vec = pinned(new Vec<Type>());
  for (let next = typeArguments.next(); next !== null; next = typeArguments.next()) vec.push(next);
  return isSameList<Type>(all.all(), vec.all(), (x, y) => x.eq2(y));
}

function areMutuallyAssignable(a: Type, b: Type): boolean {
  return a.isAssignableTo(b) && b.isAssignableTo(a);
}

function areUnionPartsEquivalentIgnoringUndefined(uncast: Type, cast: Type): boolean {
  const iterator = pinned(unionConstituents(uncast).iter());
  let count = 0;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (isTypeFlagSet(next, TYPE_FLAGS_UNDEFINED)) continue;
    count++;
  }
  const iterator2 = pinned(unionConstituents(cast).iter());
  let count2 = 0;
  for (let next = iterator2.next(); next !== null; next = iterator2.next()) {
    if (isTypeFlagSet(next, TYPE_FLAGS_UNDEFINED)) continue;
    count2++;
  }
  if (count !== count2) return false;
  const iterator3 = pinned(unionConstituents(uncast).iter());
  const set: Pinned<IdSet<Type>> = IdSet.default();
  for (let it = iterator3.next(); it !== null; it = iterator3.next()) {
    if (isTypeFlagSet(it, TYPE_FLAGS_UNDEFINED)) continue;
    set.insert(it);
  }
  const iterator4 = pinned(unionConstituents(cast).iter());
  let found: boolean = true;
  for (let next = iterator4.next(); next !== null; next = iterator4.next()) {
    if (isTypeFlagSet(next, TYPE_FLAGS_UNDEFINED)) continue;
    if (!set.contains(next)) {
      found = false;
      break;
    }
  }
  return found;
}

function getOriginalExpression(assertion: Assertion): Expr {
  "use inline";
  let current = assertion.expression;
  for (;;) {
    const inner = asAssertion(current);
    if (inner === null) break;
    current = inner.expression;
  }
  return current;
}

/** tsgolint's `isConstrainedTo`: true if `source` is `target`, or reaches it through type parameter constraints. */
function tsgolintIsConstrainedTo(source: Type, target: Type, seen: Pinned<IdSet<Type>>): boolean {
  if (source.eq2(target)) return true;
  if (!seen.insert(source)) return false;
  if (isTypeParameter(source)) {
    const constraint = getConstraintOfTypeParameter(source);
    return constraint !== null && tsgolintIsConstrainedTo(constraint, target, seen);
  }
  if (!source.isIntersection()) return false;
  const iterator = pinned(source.types().iter());
  let found: boolean = false;
  for (let part = iterator.next(); part !== null; part = iterator.next()) {
    if (tsgolintIsConstrainedTo(part, target, seen)) {
      found = true;
      break;
    }
  }
  return found;
}

function isDoubleAssertionUnnecessary(assertion: Assertion, contextualType: Type | null): Message | null {
  const innerExpression = assertion.expression;
  if (asAssertion(innerExpression) === null) return null;
  const originalType = getOriginalExpression(assertion).ty();
  const castType = assertion.node.ty();
  if (isTypeUnchanged(assertion.typeAnnotation, innerExpression, originalType, castType) && !isTypeFlagSet(castType, TYPE_FLAGS_ANY))
    return UNNECESSARY_ASSERTION;
  if (contextualType === null) return null;
  // tsgolint keeps a double assertion between two type parameters if the first isn't constrained to the second.
  const holds =
    castType.file.language.isOxlint &&
    !originalType.eq2(castType) &&
    isTypeParameter(originalType) &&
    isTypeParameter(castType) &&
    !tsgolintIsConstrainedTo(originalType, castType, pinned(IdSet.new<Type>()));
  if (holds) return null;
  return isTypeFlagSet(innerExpression.ty(), TYPE_FLAGS_ANY | TYPE_FLAGS_UNKNOWN) && originalType.isAssignableTo(contextualType)
    ? CONTEXTUALLY_UNNECESSARY
    : null;
}

function isConceptuallyLiteral(node: Expr): boolean {
  switch (node.kind().kind) {
    case ExprKindTag.Null:
    case ExprKindTag.True:
    case ExprKindTag.False:
    case ExprKindTag.Number:
    case ExprKindTag.String:
    case ExprKindTag.BigInt:
    case ExprKindTag.Regex:
    case ExprKindTag.Array:
    case ExprKindTag.Object:
    case ExprKindTag.Template:
    case ExprKindTag.Class:
    case ExprKindTag.Fn:
    case ExprKindTag.Jsx:
      return true;
    default:
      return false;
  }
}

function isEmptyObjectType(ty: Type): boolean {
  return (
    isTypeFlagSet(ty, TYPE_FLAGS_NON_PRIMITIVE) ||
    (ty.getProperties().isEmpty() &&
      ty.getCallSignatures().isEmpty() &&
      ty.getConstructSignatures().isEmpty() &&
      ty.getStringIndexType() === null &&
      ty.getNumberIndexType() === null)
  );
}

function getInnermostCall(expression: Expr): Call | null {
  let expression2 = expression;
  for (;;) {
    const kind = expression2.kind();
    switch (kind.kind) {
      case ExprKindTag.Call:
        return kind.value;
      case ExprKindTag.Await:
        expression2 = kind.value;
        continue;
      case ExprKindTag.NonNull:
        expression2 = kind.value;
        continue;
      case ExprKindTag.Binary:
        if (kind.op === BinOp.Comma) {
          expression2 = kind.right;
          continue;
        }
        break;
    }
    return null;
  }
}

function isGenericCallWithInferredTypeArguments(expression: Expr): boolean {
  const call = getInnermostCall(expression);
  return call !== null && call.typeArgs().isEmpty(TypeNode) && hasGenericCallSignature(call.callee().ty());
}

/** Returns the call or `new` that `node` is an argument of, and the argument's index. */
function asArgument(node: Expr): [Call, usize] | null {
  const nodeParent = node.parent();
  if (nodeParent.kind !== NodeKind.Expr) return null;
  const parent = nodeParent.value;
  const kind = parent.kind();
  if (!(kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New)) return null;
  const call = kind.value;
  const index = call.args().indexOfStart(node.span().start, Expr);
  if (index === null) return null;
  const args = call.args().get(index, Expr);
  return args !== null && args.eq2(node) ? [call, index] : null;
}

function isArgumentToOverloadedFunction(assertion: Assertion): boolean {
  const argument = asArgument(assertion.node);
  if (argument === null) return false;
  const [call, argIndex] = argument;
  // The callee of `foo?.bar(..)` can be `undefined`, and a union has no call signatures.
  const signatures = call.callee().ty().getNonNullableType().getCallSignatures();
  if (signatures.len() <= 1) return false;
  const paramTypes = pinned(new Vec<Type>(64));
  const iterator = pinned(signatures.intoIter());
  for (let signature = iterator.next(); signature !== null; signature = iterator.next()) {
    const param = signature.parameters().get(argIndex);
    if (param === null) return true;
    const paramType = param.getType();
    const it = param.valueDeclaration();
    const isRest = it !== null && it.kind() === SemaNodeKind.Parameter && it.hasDotDotDotToken();
    const elementType = isRest ? getTypeArguments(paramType).next() : null;
    paramTypes.push(elementType ?? paramType);
  }
  if (paramTypes.all().every(x => paramTypes.length > 0 && paramTypes.room[0].eq2(x))) return false;
  const uncastType = assertion.expression.ty();
  return !paramTypes.all().every(x => uncastType.isAssignableTo(x));
}

function isInDestructuringDeclaration(node: Expr): boolean {
  const parent = node.parent();
  if (parent.kind === NodeKind.VarDecl) {
    const declarator = parent.value;
    if (declarator.init()?.eq2(node) === true) {
      const tag = declarator.pat().tag();
      if (tag === PatTag.Object || tag === PatTag.Array) return true;
    }
  }
  return false;
}

/** ESTree's `Property`, in an object or a pattern. */
function isProperty(prop: Prop): boolean {
  return prop.kind() !== PropKind.Spread && !prop.isJsxAttribute() && !prop.isImportAttribute();
}

function isPropertyInProblematicContext(assertion: Assertion): boolean {
  const node = assertion.node;
  const nodeParent = node.parent();
  if (nodeParent.kind !== NodeKind.Prop) return false;
  const parent = nodeParent.value;
  if (!isProperty(parent) || parent.value()?.eq2(node) !== true) return false;
  const parent2 = parent.parent();
  if (parent2.kind !== NodeKind.Expr) return false;
  const objectExpr = parent2.value;
  if (objectExpr.isAssignmentTarget()) return false;
  if (objectExpr.contextualType()?.isUnion() === true) {
    const propContextualType = node.contextualType();
    if (propContextualType === null) return true;
    const nonNullableContextualType = propContextualType.getNonNullableType();
    return nonNullableContextualType.isUnion() || !assertion.expression.ty().isAssignableTo(nonNullableContextualType);
  }
  const objectParent = objectExpr.parent();
  // tsgolint 7.0 also skips one that gets its context from another assertion: `{ a: "b" as C } as D`.
  const isOxlint = node.file.language.isOxlint;
  let holds: boolean = objectParent.kind === NodeKind.Expr && objectParent.value.tag() === ExprTag.Satisfies;
  if (!holds) {
    let holds2 = isOxlint;
    if (holds2) {
      done2: {
        if (objectParent.kind === NodeKind.Expr) {
          const tag = objectParent.value.tag();
          if (tag === ExprTag.As || tag === ExprTag.AsConst) {
            holds2 = true;
            break done2;
          }
        }
        holds2 = false;
      }
    }
    holds = holds2;
  }
  let holds2 = holds;
  if (!holds2) {
    done2: {
      if (objectParent.kind === NodeKind.Expr) {
        const call = objectParent.value;
        let tag = call.tag() === ExprTag.Call;
        if (tag) {
          if (isOxlint) {
            // Between the call and the `satisfies` ESLint has a `ChainExpression` around `f?.({})`, tsgolint a
            // `ParenthesizedExpression` around `(f({}))`.
            tag = !call.isParenthesized();
            if (tag) {
              const node = call.parent();
              tag = node.kind === NodeKind.Expr && node.value.tag() === ExprTag.Satisfies;
            }
          } else {
            tag = !call.isChainRoot();
            if (tag) {
              const node = call.parent();
              tag = node.kind === NodeKind.Expr && node.value.tag() === ExprTag.Satisfies;
            }
          }
        }
        if (tag) {
          holds2 = true;
          break done2;
        }
      }
      holds2 = false;
    }
  }
  return holds2;
}

/** Returns the `AssignmentExpression` whose right side is `node`. */
function asAssignedValue(node: Expr): [Expr, BinOp | null] | null {
  const nodeParent = node.parent();
  if (nodeParent.kind !== NodeKind.Expr) return null;
  const parent = nodeParent.value;
  const kind = parent.kind();
  if (kind.kind === ExprKindTag.Assign) {
    const op = kind.op !== 255 ? (kind.op as BinOp) : null;
    if (kind.value.eq2(node) && !parent.isAssignmentTarget()) return [parent, op];
  }
  return null;
}

function isAssignmentInNonStatementContext(node: Expr): boolean {
  const assignedValue = asAssignedValue(node);
  if (assignedValue === null) return false;
  const assignment = assignedValue[0];
  const parent = assignment.parent();
  return !(parent.kind === NodeKind.Stmt && parent.value.kind().kind === StmtKindTag.Expr);
}

function isRightHandSideOfLogicalAssignment(node: Expr): boolean {
  "use inline";
  const assignedValue = asAssignedValue(node);
  if (
    assignedValue !== null &&
    assignedValue[1] !== null &&
    (assignedValue[1] === BinOp.And || assignedValue[1] === BinOp.Or || assignedValue[1] === BinOp.Nullish)
  )
    return true;
  return false;
}

function isInGenericContext(node: Expr): boolean {
  let seenFunction: boolean = false;
  const iterator = pinned(nodeAncestors({ kind: NodeKind.Expr, value: node }));
  for (let current = iterator.next(); current !== null; current = iterator.next()) {
    switch (current.kind) {
      case NodeKind.Func: {
        const func = current.value;
        const kind = func.kind();
        if (!(kind === FnKind.Arrow || kind === FnKind.Expr || kind === FnKind.Decl) && node.file.language.isOxlint) continue;
        const currentFunc = current.value;
        if (currentFunc.hasBody() && currentFunc.kind() !== FnKind.StaticBlock) {
          // For tsgolint a method isn't a function expression, so it keeps looking further out.
          if (seenFunction || currentFunc.body().kind !== FnBodyKind.Expr) return false;
          seenFunction = true;
          continue;
        }
        break;
      }
      case NodeKind.Expr: {
        const current2 = current.value;
        const kind = current2.kind();
        let call: Call;
        let isNew: boolean;
        if (kind.kind === ExprKindTag.Call) {
          call = kind.value;
          isNew = false;
        } else if (kind.kind === ExprKindTag.New) {
          call = kind.value;
          isNew = true;
        } else {
          continue;
        }
        const callee = call.callee();
        const holds =
          !call.typeArgs().isEmpty(TypeNode) ||
          (!isNew &&
            isMemberExpression(callee) &&
            !callee.isChainRoot() &&
            isSomeAnd(call.args().around(node.span().start, Expr), around => around.eq2(node)));
        if (holds) continue;
        if (hasGenericCallSignature(callee.ty())) return true;
        continue;
      }
    }
  }
  return false;
}

function hasPhantomTypeArgumentMismatch(node: Expr, uncastType: Type, contextualType: Type): boolean {
  "use inline";
  return (
    isInGenericContext(node) &&
    (hasPhantomTypeArguments(uncastType) || hasPhantomTypeArguments(contextualType)) &&
    !haveSameTypeArguments(uncastType, contextualType)
  );
}

/** True if the parent is a `TSAsExpression`, a `TSTypeAssertion`, a `SpreadElement` or a `TSSatisfiesExpression`. */
function hasParentToSkip(node: Expr): boolean {
  const parent = node.parent();
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    if (kind.kind === ExprKindTag.As || kind.kind === ExprKindTag.AsConst || kind.kind === ExprKindTag.Satisfies) return true;
    if (kind.kind === ExprKindTag.Spread) return !parent2.isAssignmentTarget() && parent2.jsxContainerSpan() === null;
    return false;
  }
  if (parent.kind === NodeKind.Prop) {
    const parent2 = parent.value;
    if (!(parent2.kind() === PropKind.Spread && !parent2.isJsxAttribute())) return false;
    const parent3 = parent2.parent();
    return !(parent3.kind === NodeKind.Expr && parent3.value.isAssignmentTarget());
  }
  return false;
}

/**
 * tsgolint's `isPropertyInInferredCallbackReturn`: `a.map(b => ({ c: "d" as C }))`. The callback's return type is
 * inferred from the property's type.
 */
function tsgolintIsPropertyInInferredCallbackReturn(node: Expr): boolean {
  const nodeParent = node.parent();
  if (nodeParent.kind !== NodeKind.Prop) return false;
  const parent = nodeParent.value;
  if (parent.kind() !== PropKind.Init || parent.value()?.eq2(node) !== true) return false;
  const parent2 = parent.parent();
  if (parent2.kind !== NodeKind.Expr) return false;
  const object = parent2.value;
  let tag = object.tag() === ExprTag.Object;
  if (tag) {
    const parent = object.parent();
    done: {
      if (parent.kind === NodeKind.Func) {
        const callback = parent.value;
        if (callback.isArrow()) {
          const body = callback.body();
          if (body.kind === FnBodyKind.Expr && body.value.eq2(object)) {
            tag = true;
            break done;
          }
        }
      }
      tag = false;
    }
  }
  return tag && isInGenericContext(node);
}

/**
 * tsgolint's `hasGenericInferenceParameterAtArgument`: true if the parameter's declared type has a type variable at
 * `elementPath`, which leads from the argument inward.
 */
function tsgolintHasGenericInferenceParameterAtArgument(call: Expr, argIndex: usize, elementPath: Pulled<usize>): boolean {
  const resolvedSignature = call.resolvedSignature();
  const declaration = resolvedSignature !== null ? resolvedSignature.declaration() : null;
  if (declaration === null) return false;
  // A constructor signature's type parameters are the class's.
  const children = query(declaration.file, q => q.nodeChildren(declaration.raw));
  if (!children.some(x => TsNode.new(declaration.file, declaration.raw.file, x).kind() === SemaNodeKind.TypeParameter)) {
    let kind = declaration.kind() === SemaNodeKind.Constructor;
    if (kind) {
      const node = declaration.parent();
      if (node !== null) {
        const children = query(node.file, q => q.nodeChildren(node.raw));
        kind = children.some(x => TsNode.new(node.file, node.raw.file, x).kind() === SemaNodeKind.TypeParameter);
      } else {
        kind = false;
      }
    }
    if (!kind) return false;
  }
  const children2 = query(declaration.file, q => q.nodeChildren(declaration.raw));
  const params = pinned(new Vec<TsNode>(128));
  for (const item of children2) {
    const it = TsNode.new(declaration.file, declaration.raw.file, item);
    if (it.kind() !== SemaNodeKind.Parameter) continue;
    const name = it.getName();
    if (!(name === null || !isText(name.text(), "this"))) continue;
    params.push(it);
  }
  const paramIndex = Math.min(argIndex, Math.max(params.length - 1, 0));
  if (paramIndex >= params.length) return false;
  const param = params.room[paramIndex];
  const typeNode = param.typeNode();
  const paramType = typeNode !== null ? typeNode.getTypeAtLocation() : null;
  if (paramType === null) return false;
  let paramType2 = paramType;
  if (param.hasDotDotDotToken()) {
    const typeArguments = pinned(getTypeArguments(paramType2));
    const last = Math.max(typeArguments.sizeHint()[0] - 1, 0);
    let found: Type | null = null;
    let count = 0;
    for (let next = typeArguments.next(); next !== null; next = typeArguments.next()) {
      if (!(count++ >= Math.min(argIndex - paramIndex, last))) continue;
      found = next;
      break;
    }
    paramType2 = found ?? paramType2;
  }
  // An optional parameter's symbol type includes `undefined`, so it isn't a tuple and has nothing at an index.
  const options = typesCompilerOptions(call.file);
  const isOptional = param.hasQuestionToken() && isStrictCompilerOptionEnabled(options, CompilerOption.StrictNullChecks);
  const most = isOptional ? 0 : USIZE_MAX;
  let count = 0;
  while (count < most) {
    if (!elementPath.has()) break;
    const elementIndex = elementPath.take();
    count++;
    const isTupleType = paramType2.isTupleType();
    let elementType: Type | null;
    if (isTupleType) {
      const typeArguments = paramType2.getTypeArguments();
      elementType = typeArguments.get(Math.min(elementIndex, Math.max(typeArguments.len() - 1, 0)));
    } else {
      elementType = paramType2.getNumberIndexType();
    }
    if (elementType !== null) paramType2 = elementType;
    else break;
  }
  return containsTypeVariable(paramType2);
}

/**
 * tsgolint's `isNestedInArrayLiteralArgumentToGenericCall`: `new Map([["a", b as string]])`. Even if the context
 * accepts the element, that doesn't determine what's inferred from it.
 */
function tsgolintIsNestedInArrayLiteralArgumentToGenericCall(node: Expr): boolean {
  // From the innermost array outward.
  const elementPath = pinned(new Vec<usize>(64));
  let child: WalkNode = { kind: NodeKind.Expr, value: node };
  const iterator = pinned(nodeAncestors({ kind: NodeKind.Expr, value: node }));
  for (let current = iterator.next(); current !== null; current = iterator.next()) {
    const element = child;
    child = current;
    if (current.kind === NodeKind.Func) {
      const func = current.value;
      const kind = func.kind();
      if (kind === FnKind.Expr || kind === FnKind.Arrow) return false;
    }
    if (current.kind !== NodeKind.Expr) continue;
    const array = current.value;
    const kind = array.kind();
    if (kind.kind !== ExprKindTag.Array) continue;
    const elements = kind.value;
    let found: usize | null = null;
    let count = 0;
    for (const element2 of elements.each(Expr)) {
      if (nodeEq({ kind: NodeKind.Expr, value: element2 }, element)) {
        found = count;
        break;
      }
      count++;
    }
    const elementIndex = found ?? elements.getLen(Expr);
    elementPath.push(elementIndex);
    const arrayParent = array.parent();
    let argument: Expr;
    let isSpread: boolean;
    if (arrayParent.kind === NodeKind.Expr && arrayParent.value.tag() === ExprTag.Spread) {
      argument = arrayParent.value;
      isSpread = true;
    } else {
      argument = array;
      isSpread = false;
    }
    const argumentParent = argument.parent();
    if (argumentParent.kind !== NodeKind.Expr) continue;
    const parent = argumentParent.value;
    const parentKind = parent.kind();
    if (!(parentKind.kind === ExprKindTag.Call || parentKind.kind === ExprKindTag.New)) continue;
    const call = parentKind.value;
    if (!call.typeArgs().isEmpty(TypeNode)) return false;
    if (call.callee().eq2(argument)) continue;
    let found2: usize | null = null;
    let count2 = 0;
    for (const arg of call.args().each(Expr)) {
      if (arg.eq2(argument)) {
        found2 = count2;
        break;
      }
      count2++;
    }
    const argIndex = found2 ?? call.args().getLen(Expr);
    let argIndex2: usize;
    let skipped: usize;
    if (isSpread) {
      argIndex2 = argIndex + elementIndex;
      skipped = 1;
    } else {
      argIndex2 = argIndex;
      skipped = 0;
    }
    const skipped2 = skipped;
    const all = elementPath.all();
    return tsgolintHasGenericInferenceParameterAtArgument(
      parent,
      argIndex2,
      new Pulled<usize>(
        [],
        (function* (): Generator<usize> {
          let count = 0;
          for (let i = all.length - 1; i >= 0; i--) {
            if (!(count++ >= skipped2)) continue;
            yield all[i];
          }
        })(),
      ),
    );
  }
  return false;
}

/**
 * TypeScript's `getAssignmentReducedType`: the members of the union `declared` that remain after `assigned` is
 * assigned to a variable of that type.
 */
function getAssignmentReducedType(declared: Type, assigned: Type): Vec<Type> {
  if (assigned.hasFlags(TYPE_FLAGS_NEVER)) return new Vec<Type>(96);
  const iterator = pinned(declared.types().iter());
  const members = pinned(new Vec<Type>(96));
  for (let next = iterator.next(); next !== null; next = iterator.next()) members.push(next);
  const iterator2 = pinned(unionConstituents(assigned).iter());
  const assigned2 = pinned(new Vec<Type>(96));
  for (let next = iterator2.next(); next !== null; next = iterator2.next()) assigned2.push(next);
  if (isSameList(members.all(), assigned2.all(), (x, y) => x.eq2(y))) return members.moved();
  const types = members.all();
  const left = pinned(new Vec<Type>(96));
  for (const type2 of types) {
    if (!assigned2.all().some(x => x.isAssignableTo(type2))) continue;
    left.push(type2);
  }
  const x = assigned2.all().every(x2 => {
    return left.all().some(x => x2.isAssignableTo(x));
  });
  if (x) return left.moved();
  return members.moved();
}

/**
 * tsgolint's `isInNarrowingAssignment`, for an assertion that's the whole assigned value. `a = b as C;` narrows `a`
 * for the following statements, so the fact that `a` accepts `b` doesn't make the assertion unnecessary.
 */
function tsgolintIsInNarrowingAssignment(node: Expr, uncastType: Type, castType: Type): boolean {
  // Walk up to the assignment whose value is `node`, or contains it: `a = b && (a as C)`, `[a] = [a as C]`. Other
  // kinds of values aren't handled, so this skips more than tsgolint does.
  let current = node;
  let isInLiteral: boolean = false;
  let target: Expr;
  outer: for (;;) {
    const currentParent = current.parent();
    let parent: Expr;
    if (currentParent.kind === NodeKind.Expr) {
      parent = currentParent.value;
    } else {
      if (currentParent.kind === NodeKind.Prop && currentParent.value.value()?.eq2(current) === true) {
        const property = currentParent.value;
        const propertyParent = property.parent();
        if (propertyParent.kind === NodeKind.Expr) parent = propertyParent.value;
        else return false;
      } else {
        return false;
      }
    }
    const kind = parent.kind();
    matched: {
      switch (kind.kind) {
        case ExprKindTag.Binary:
          switch (kind.op) {
            case BinOp.Or:
            case BinOp.Nullish:
              if (kind.left.eq2(current) && !isInLiteral) {
                // These discard `null` and `undefined` themselves.
                if (uncastType.getNonNullableType().eq2(castType.getNonNullableType())) return false;
                break matched;
              }
              break matched;
            case BinOp.And:
              break matched;
            case BinOp.Comma:
              if (kind.right.eq2(current)) break matched;
              break;
          }
          break;
        case ExprKindTag.Cond:
          if (!kind.test.eq2(current)) break matched;
          break;
        case ExprKindTag.Array:
        case ExprKindTag.Object:
        case ExprKindTag.Spread:
          if (!parent.isAssignmentTarget()) {
            isInLiteral = true;
            break matched;
          }
          break;
        case ExprKindTag.Assign:
          if (kind.op === 255) {
            const target2 = kind.target;
            if (kind.value.eq2(current) && !parent.isAssignmentTarget()) {
              target = target2;
              break outer;
            }
          }
          break;
      }
      return false;
    }
    current = parent;
  }
  const x = isInLiteral;
  const tag = target.tag();
  let receiverType: Type;
  if (!x) {
    receiverType = target.ty();
  } else if (x && (tag === ExprTag.Array || tag === ExprTag.Object)) {
    const it = node.contextualType();
    if (it !== null) receiverType = it;
    else return false;
  } else {
    return false;
  }
  const receiverType2 = receiverType.getBaseConstraintOfType() ?? receiverType;
  if (!receiverType2.isUnion()) return false;
  const list = pinned(getAssignmentReducedType(receiverType2, uncastType));
  const assignmentReducedType = pinned(getAssignmentReducedType(receiverType2, castType));
  return !isSameList(list.all(), assignmentReducedType.all(), (x, y) => x.eq2(y));
}

function shouldSkipContextualTypeFallback(assertion: Assertion, castIsAny: boolean, given: [Type, Type]): boolean {
  const [uncastType, castType] = given;
  const { node, expression } = assertion;
  if (node.file.language.isOxlint && tsgolintIsInNarrowingAssignment(node, uncastType, castType)) return true;
  if (castIsAny) {
    const parent = node.parent();
    let isInLogicalExpression: boolean = false;
    if (parent.kind === NodeKind.Expr) {
      const parent2 = parent.value;
      const kind = parent2.kind();
      if (kind.kind === ExprKindTag.Binary && (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish)) {
        isInLogicalExpression = true;
      }
    }
    return isInLogicalExpression || isInGenericContext(node) || (node.file.language.isOxlint && isPropertyInProblematicContext(assertion));
  }
  // A template with expressions can be widened to `string` even if the contextual type still accepts it.
  if (
    isTemplateLiteralWithExpressions(expression) ||
    hasParentToSkip(node) ||
    expression.tag() === ExprTag.Array ||
    isInDestructuringDeclaration(node) ||
    isPropertyInProblematicContext(assertion) ||
    isAssignmentInNonStatementContext(node) ||
    isRightHandSideOfLogicalAssignment(node) ||
    isArgumentToOverloadedFunction(assertion) ||
    (node.file.language.isOxlint && tsgolintIsPropertyInInferredCallbackReturn(node))
  )
    return true;
  if (!(isInGenericContext(node) && !isConceptuallyLiteral(getOriginalExpression(assertion)))) return false;
  const parent = node.parent();
  return !(parent.kind === NodeKind.Prop && isProperty(parent.value));
}

function getUncastType(expression: Expr): Type {
  const isOxlint = expression.file.language.isOxlint;
  // For an IIFE, the function's return type. ESLint has a `ChainExpression` around an optional call, tsgolint
  // doesn't.
  const kind = expression.kind();
  if (kind.kind === ExprKindTag.Call) {
    const call = kind.value;
    if (isOxlint || !expression.isChainRoot()) {
      const callee = call.callee().asFn();
      if (callee !== null) {
        const signature = call.callee().ty().getCallSignatures().first();
        if (signature !== null) {
          const returnType = signature.getReturnType();
          // tsgolint's `utils.IsTypeFlagSet` checks the type's own flags, so a union with `undefined` is left as is.
          const isUndefined = isOxlint ? returnType.hasFlags(TYPE_FLAGS_UNDEFINED) : isTypeFlagSet(returnType, TYPE_FLAGS_UNDEFINED);
          // The type inferred for `() => {}` should be `void`.
          if (callee.returnType() === null && isUndefined) return typesGetVoidType(expression.file);
          return returnType;
        }
      }
    }
  }
  // tsgolint 7.0: a call's type arguments aren't inferred from the asserted type.
  if (isOxlint) {
    let call = expression;
    let awaits: i32 = 0;
    for (;;) {
      const kind = call.kind();
      if (kind.kind !== ExprKindTag.Await) break;
      call = kind.value;
      awaits = (awaits + 1) | 0;
    }
    const kind = call.kind();
    if (kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New || kind.kind === ExprKindTag.TaggedTemplate) {
      if (kind.value.typeArgs().isEmpty(TypeNode)) {
        const ty = call.contextFreeTypeOfFreshlyResolvedCall();
        let sum = ty;
        for (let item = 0; item < awaits; item++) sum = sum.getAwaitedType() ?? sum;
        return sum;
      }
    }
  }
  return expression.ty();
}

/**
 * Looks for a call that infers its type arguments. It skips functions and assertions, which have their own contextual
 * types.
 */
class InferringCallFinder implements Value {
  constructor(
    /** The number of enclosing functions and assertions. */
    public hidden: u32,
    public isFound: boolean,
  ) {}

  static default(): InferringCallFinder {
    return new InferringCallFinder(0, false);
  }

  static hides(node: WalkNode): boolean {
    if (node.kind === NodeKind.Expr) {
      const e = node.value;
      if (e.asFn() !== null) return true;
      const tag = e.tag();
      if (tag === ExprTag.As || tag === ExprTag.AsConst || tag === ExprTag.Satisfies) return true;
    }
    return false;
  }

  enter(this: Pinned<InferringCallFinder>, node: WalkNode): void {
    const more = bitOf(InferringCallFinder.hides(node));
    this.hidden = (this.hidden + more) >>> 0;
    if (this.hidden === 0 && !this.isFound && node.kind === NodeKind.Expr) {
      const e = node.value;
      if (infersTypeArguments(e) === true) {
        // If its type is the same without a contextual type, the assertion doesn't affect it.
        this.isFound = !e.contextFreeTypeOfFreshlyResolvedCall().eq2(e.ty());
      }
    }
  }

  exit(this: Pinned<InferringCallFinder>, node: WalkNode): void {
    "use inline";
    this.hidden = Math.max(this.hidden - bitOf(InferringCallFinder.hides(node)), 0);
  }
}

/**
 * True if the call, `new` or tagged template `node` has its type arguments inferred. `null` if it's none of these, or
 * if the signature it resolves to has no declaration.
 */
function infersTypeArguments(node: Expr): boolean | null {
  const kind = node.kind();
  if (!(kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New || kind.kind === ExprKindTag.TaggedTemplate)) return null;
  const call = kind.value;
  if (!call.typeArgs().isEmpty(TypeNode)) return false;
  const resolvedSignature = node.resolvedSignature();
  if (resolvedSignature === null) return null;
  const declaration = resolvedSignature.declaration();
  if (declaration === null) return null;
  // A constructor signature's type parameters are the class's.
  const generic = declaration.kind() === SemaNodeKind.Constructor ? declaration.parent() : declaration;
  const all: Lasting<TsNode[]> = generic !== null ? [generic] : [];
  let found: boolean = false;
  outer: for (const part of all) {
    const children = query(part.file, q => q.nodeChildren(part.raw));
    for (const item of children) {
      if (TsNode.new(part.file, part.raw.file, item).kind() === SemaNodeKind.TypeParameter) {
        found = true;
        break outer;
      }
    }
  }
  return found;
}

/**
 * `Array.from(a.querySelectorAll("b")) as C[]`: the asserted type also becomes the inner call's contextual type,
 * through the outer call's type parameters. Such an assertion isn't reported.
 */
function assertedTypeReachesCallInArguments(expression: Expr): boolean {
  let call = expression;
  for (;;) {
    const kind = call.kind();
    if (kind.kind !== ExprKindTag.Await) break;
    call = kind.value;
  }
  const kind = call.kind();
  if (!(kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New || kind.kind === ExprKindTag.TaggedTemplate)) return false;
  const it = kind.value;
  // Without type parameters to infer, an argument's contextual type doesn't depend on the assertion.
  const infers = infersTypeArguments(call);
  if (infers === false) return false;
  // Arguments can be matched to parameters if nothing is spread.
  const isByIndex =
    infers !== null &&
    call.kind().kind !== ExprKindTag.TaggedTemplate &&
    !it.args().some(Expr, argument => argument.tag() === ExprTag.Spread);
  const calls = pinned(InferringCallFinder.default());
  let count = 0;
  for (const argument of it.args().each(Expr)) {
    const i = count++;
    // The same goes for a parameter without a type variable.
    if (!isByIndex || tsgolintHasGenericInferenceParameterAtArgument(call, i, new Pulled<usize>([]))) {
      walkNode({ kind: NodeKind.Expr, value: argument }, calls);
    }
  }
  return calls.isFound;
}

function fixAssertion(fixer: File, assertion: Assertion): Pinned<Vec<Pinned<Fix>>> | null {
  const { node, expression, typeAnnotation } = assertion;
  if (node.isAngleBracketAssertion()) {
    let typeAnnotation2: Span;
    if (typeAnnotation !== null) {
      typeAnnotation2 = typeAnnotation.span();
    } else {
      const constKeywordSpan = node.constKeywordSpan();
      if (constKeywordSpan === null) return null;
      typeAnnotation2 = constKeywordSpan;
    }
    const iterator = pinned(tokensBefore(fixer, typeAnnotation2));
    let openingAngleBracket: TokensToken | null = null;
    for (let it = iterator.next(); it !== null; it = iterator.next()) {
      if (it.isPunctuator("<")) {
        openingAngleBracket = it;
        break;
      }
    }
    if (openingAngleBracket === null) return null;
    const iterator2 = pinned(tokensAfter(fixer, typeAnnotation2));
    let token: TokensToken | null = null;
    for (let next = iterator2.next(); next !== null; next = iterator2.next()) {
      if (next.isPunctuator(">")) {
        token = next;
        break;
      }
    }
    if (token === null) return null;
    // Without the angle brackets the operand starts where the assertion did. There a `{`, a `function` or a `class`
    // can be mistaken for a block or a declaration.
    const firstOperandToken = tokenAfter(fixer, token);
    if (firstOperandToken === null) return null;
    const needsParens =
      isStartOfExpressionStatementNeedingParentheses(node, firstOperandToken) ||
      isStartOfArrowFunctionBodyNeedingParentheses(node, firstOperandToken);
    const remove = pinned(fixerRemove(fixer, Span.new(openingAngleBracket.raw.start, token.raw.end)));
    return needsParens
      ? vecOf([pinned(fixerInsertBefore(fixer, node, "(")), remove, pinned(fixerInsertAfter(fixer, node, ")"))])
      : vecOf<Pinned<Fix>>([remove]);
  }
  const iterator = pinned(tokensAfter(fixer, expression));
  let openingAngleBracket: TokensToken | null = null;
  for (let it = iterator.next(); it !== null; it = iterator.next()) {
    if (it.raw.kind === TokenKind.Identifier && it.is("as")) {
      openingAngleBracket = it;
      break;
    }
  }
  if (openingAngleBracket === null) return null;
  const tokenBeforeAs = tokensBefore(fixer, openingAngleBracket).withComments().next();
  if (tokenBeforeAs === null) return null;
  return vecOf<Pinned<Fix>>([pinned(fixerRemove(fixer, Span.new(tokenBeforeAs.raw.end, node.span().end)))]);
}

/** `node` is the range of a `TSNonNullExpression`, which ends with its `!`. */
function fixNonNullAssertion(fixer: File, node: Span): Fix {
  "use inline";
  return fixerRemove(fixer, Span.new(Math.max(node.end - 1, 0), node.end));
}
