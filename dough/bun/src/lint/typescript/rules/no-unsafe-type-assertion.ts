"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { pinned } from "../../../../rust/vec.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx, Details } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { skipTrivia } from "../../tokens/index.ts";
import { isIntrinsicErrorType, isObjectFlagSet, isObjectType, isTypeParameter } from "../../types/tsutils.ts";
import type { Type } from "../../types/ty.ts";
import { isUnsafeAssignment } from "../../types/utils/is-unsafe-assignment.ts";
import { isTypeAnyType, isTypeUnknownType } from "../../types/utils/predicates.ts";
import { OBJECT_FLAGS_OBJECT_LITERAL } from "../../../sema/check/services/vocabulary.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow type assertions that narrow a type. */
export class NoUnsafeTypeAssertion implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("no-unsafe-type-assertion", Kind.Problem).getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.As]);
  }

  checkExpression(node: Expr, cx: Pinned<Cx<NoUnsafeTypeAssertion>>): void {
    const kind = node.kind();
    if (kind.kind !== ExprKindTag.As) return;
    const { expr: expression, ty: typeAnnotation } = kind;
    const expressionType = expression.ty();
    const assertedType = typeAnnotation.ty();
    // oxlint points at the expression: `<A>b`.
    const reportSpan = cx.base.file.language.isOxlint ? expression.outerSpan() : node.span();
    // `as A`, `<A>`
    const operand = expression.outerSpan();
    const annotation = typeAnnotation.outerSpan();
    // tsgolint labels the two types and marks the assertion.
    const x = node.span().start < operand.start;
    const assertion = x
      ? Span.new(node.span().start, (skipTrivia(cx.base.file.hir.text, annotation.end) + 1) >>> 0)
      : Span.new(skipTrivia(cx.base.file.hir.text, operand.end), annotation.end);
    const labels = (labels2: Pinned<Details>): void => {
      const original = isIntrinsicErrorType(expressionType) ? pinned(Buf.ofText("error")) : pinned(expressionType.toText());
      const asserted = isIntrinsicErrorType(assertedType) ? pinned(Buf.ofText("error")) : pinned(assertedType.toText());
      labels2.first_2(`Original expression has type \`${asUtf8(original.bytes())}\`.`);
      labels2.push_2(annotation, `Asserted type is \`${asUtf8(asserted.bytes())}\`.`);
      labels2.push(assertion, "");
    };
    if (expressionType.eq2(assertedType) || expressionType.isUnresolved() || assertedType.isUnresolved()) return;
    // Asserting unknown ==> any.
    if (isTypeAnyType(assertedType) && isTypeUnknownType(expressionType)) {
      cx.report(reportSpan, UNSAFE_TO_ANY_TYPE_ASSERTION).commentsApplyAt(assertion).data("type", "`any`").labelsWith(labels).drop();
      return;
    }
    const unsafeExpressionAny = isUnsafeAssignment(expressionType, assertedType, expression);
    if (unsafeExpressionAny !== null) {
      cx.report(reportSpan, UNSAFE_OF_ANY_TYPE_ASSERTION)
        .commentsApplyAt(assertion)
        .data("type", getAnyTypeName(unsafeExpressionAny.sender))
        .labelsWith(labels)
        .drop();
      return;
    }
    const unsafeAssertedAny = isUnsafeAssignment<Expr | null>(assertedType, expressionType, null);
    if (unsafeAssertedAny !== null) {
      cx.report(reportSpan, UNSAFE_TO_ANY_TYPE_ASSERTION)
        .commentsApplyAt(assertion)
        .data("type", getAnyTypeName(unsafeAssertedAny.sender))
        .labelsWith(labels)
        .drop();
      return;
    }
    // An object literal's widened type doesn't fail the excess property check.
    const expressionWidenedType = isObjectLiteralType(expressionType) ? expressionType.getWidenedType() : expressionType;
    if (expressionWidenedType.isAssignableTo(assertedType)) return;
    let message = UNSAFE_TYPE_ASSERTION;
    if (isTypeParameter(assertedType)) {
      const constraint = assertedType.getBaseConstraintOfType();
      if (constraint === null) {
        message = UNSAFE_TO_UNCONSTRAINED_TYPE_ASSERTION;
      } else if (constraint !== null && expressionWidenedType.isAssignableTo(constraint)) {
        message = UNSAFE_TYPE_ASSERTION_ASSIGNABLE_TO_CONSTRAINT;
      }
    }
    cx.report(reportSpan, message).commentsApplyAt(assertion).data<Pinned<Buf>>("type", assertedType.toText()).labelsWith(labels).drop();
  }

  static new(given: Lasting<Json[]>): NoUnsafeTypeAssertion {
    return new NoUnsafeTypeAssertion();
  }

  onExpr(node: Expr, cx: Pinned<Cx<NoUnsafeTypeAssertion>>): void {
    this.checkExpression(node, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const UNSAFE_OF_ANY_TYPE_ASSERTION: Message = Message.new(
  "unsafeOfAnyTypeAssertion",
  "Unsafe assertion from {{type}} detected: consider using type guards or a safer assertion.",
);

const UNSAFE_TO_ANY_TYPE_ASSERTION: Message = Message.new(
  "unsafeToAnyTypeAssertion",
  "Unsafe assertion to {{type}} detected: consider using a more specific type to ensure safety.",
);

const UNSAFE_TO_UNCONSTRAINED_TYPE_ASSERTION: Message = Message.new(
  "unsafeToUnconstrainedTypeAssertion",
  "Unsafe type assertion: '{{type}}' could be instantiated with an arbitrary type which could be unrelated to the original type.",
);

const UNSAFE_TYPE_ASSERTION: Message = Message.new(
  "unsafeTypeAssertion",
  "Unsafe type assertion: type '{{type}}' is more narrow than the original type.",
);

const UNSAFE_TYPE_ASSERTION_ASSIGNABLE_TO_CONSTRAINT: Message = Message.new(
  "unsafeTypeAssertionAssignableToConstraint",
  "Unsafe type assertion: the original type is assignable to the constraint of type '{{type}}', but '{{type}}' could be instantiated with a different subtype of its constraint.",
);

function getAnyTypeName(ty: Type): string {
  "use inline";
  if (isIntrinsicErrorType(ty)) return "error typed";
  return "`any`";
}

function isObjectLiteralType(ty: Type): boolean {
  return isObjectType(ty) && isObjectFlagSet(ty, OBJECT_FLAGS_OBJECT_LITERAL);
}
