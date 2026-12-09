"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { pinned } from "../../../../rust/vec.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { type Case, StmtKindTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx, Details } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { Kind, Message, Meta, On, PRESETS_RECOMMENDED_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Type } from "../../types/ty.ts";
import { getEnumKeyForLiteral, getEnumLiterals, isMismatchedEnumComparisonTypes } from "../../types/utils/enum-utils.ts";
import { getStaticValue } from "../../utils/eslint-utils/get-static-value.ts";
import { StaticValueKind } from "../../utils/eslint-utils/static-value.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { type LiteralValue, LiteralValueKind } from "../../../sema/check/services/vocabulary.ts";
import { BinOp, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow comparing an enum value with a non-enum value. */
export class NoUnsafeEnumComparison implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("no-unsafe-enum-comparison", Kind.Suggestion)
      .getHasSuggestions()
      .withPresets(PRESETS_RECOMMENDED_TYPE_CHECKED)
      .getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Binary]).cases();
  }

  static new(given: Lasting<Json[]>): NoUnsafeEnumComparison {
    return new NoUnsafeEnumComparison();
  }

  onExpr(node: Expr, cx: Pinned<Cx<NoUnsafeEnumComparison>>): void {
    const kind = node.kind();
    if (!(
      kind.kind === ExprKindTag.Binary &&
      (kind.op === BinOp.Lt ||
        kind.op === BinOp.Le ||
        kind.op === BinOp.Gt ||
        kind.op === BinOp.Ge ||
        kind.op === BinOp.EqEq ||
        kind.op === BinOp.NotEq ||
        kind.op === BinOp.EqEqEq ||
        kind.op === BinOp.NotEqEq)
    ))
      return;
    const { left, right } = kind;
    const leftType = left.ty();
    const rightType = right.ty();
    if (!isMismatchedEnumComparisonTypes(leftType, rightType)) return;
    // oxlint points at the left side.
    const reportSpan = cx.base.file.language.isOxlint ? left.outerSpan() : node.span();
    const report = pinned(
      cx
        .report(reportSpan, MISMATCHED_CONDITION)
        .commentsApplyAt(node.span())
        .labelsWith((labels: Pinned<Details>): void => {
          labels.first_2(`Left operand: ${asUtf8(leftType.toText().bytes())}`);
          labels.push_2(right.outerSpan(), `Right operand: ${asUtf8(rightType.toText().bytes())}`);
          labels.push(node, "");
        }),
    );
    const gone = pinned(
      report.suggest(REPLACE_VALUE_WITH_ENUM, (fixer: File): Pinned<Fix> | null => {
        // `Fruit.Apple === 'apple'` becomes `Fruit.Apple === Fruit.Apple`, and likewise for the left side.
        const leftEnumKey = enumKeyOfValue(leftType, right);
        if (leftEnumKey !== null) return fixerReplace<Expr, Pinned<Buf>>(fixer, right, leftEnumKey);
        const rightEnumKey = enumKeyOfValue(rightType, left);
        if (rightEnumKey === null) return null;
        return fixerReplace<Expr, Pinned<Buf>>(fixer, left, rightEnumKey);
      }),
    );
    gone.drop();
  }

  onCase(node: Case, cx: Pinned<Cx<NoUnsafeEnumComparison>>): void {
    const test = node.test();
    if (test === null) return;
    const nodeParent = node.parent();
    if (nodeParent.kind !== NodeKind.Stmt) return;
    const parent = nodeParent.value;
    const kind = parent.kind();
    if (kind.kind !== StmtKindTag.Switch) return;
    const discriminant = kind.expr;
    if (isMismatchedEnumComparisonTypes(discriminant.ty(), test.ty())) {
      // oxlint points at the `switch`'s discriminant.
      const reportSpan = cx.base.file.language.isOxlint ? discriminant.outerSpan() : node.span();
      const gone = pinned(
        cx
          .report(reportSpan, MISMATCHED_CASE)
          .commentsApplyAt(node.span())
          .labelsWith(labels => {
            labels.first_2(`Switch value: ${asUtf8(discriminant.ty().toText().bytes())}`);
            labels.push_2(test.outerSpan(), `Case value: ${asUtf8(test.ty().toText().bytes())}`);
            labels.push(node.span(), "");
          }),
      );
      gone.drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const MISMATCHED_CASE: Message = Message.new(
  "mismatchedCase",
  "The case statement does not have a shared enum type with the switch predicate.",
);

const MISMATCHED_CONDITION: Message = Message.new(
  "mismatchedCondition",
  "The two values in this comparison do not have a shared enum type.",
);

const REPLACE_VALUE_WITH_ENUM: Message = Message.new("replaceValueWithEnum", "Replace with an enum value comparison.");

/** Returns how to write the member of the enum `enumType` that has `value`'s static value. */
function enumKeyOfValue(enumType: Type, value: Expr): Pinned<Buf> | null {
  const staticValue = getStaticValue(value, null);
  if (staticValue === null) return null;
  let literal: LiteralValue;
  if (staticValue.kind === StaticValueKind.String) {
    const text = staticValue.value;
    literal = { kind: LiteralValueKind.String, value: cowDeref_U8s(text) };
  } else if (staticValue.kind === StaticValueKind.Number) {
    const number = staticValue.value;
    literal = { kind: LiteralValueKind.Number, value: number };
  } else {
    return null;
  }
  return getEnumKeyForLiteral(getEnumLiterals(enumType).all(), literal);
}
