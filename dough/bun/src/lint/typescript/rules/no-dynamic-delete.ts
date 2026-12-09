"use on demand";
"use among threads";
import { ExprKindTag } from "../../../ahead.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On, PRESETS_STRICT } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow using the `delete` operator on computed key expressions. */
export class NoDynamicDelete implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("no-dynamic-delete", Kind.Suggestion).withPresets(PRESETS_STRICT);
  }

  static get ON(): Pinned<On> {
    return On.new().withUnaries([UnOp.Delete]);
  }

  static new(given: Lasting<Json[]>): NoDynamicDelete {
    return new NoDynamicDelete();
  }

  onUnary(expr: Expr, cx: Pinned<Cx<NoDynamicDelete>>): void {
    const exprUnary = expr.asUnary();
    if (exprUnary === null) return;
    const operand = exprUnary[1];
    const index = operand.index();
    if (index === null) return;
    // ESLint has a `ChainExpression` around `a?.[b]`.
    // It doesn't look inside parentheses: `delete (a[b])`.
    const isAcceptable = cx.base.file.language.isOxlint
      ? operand.isParenthesized() || oxlintIsAcceptableIndexExpression(index)
      : isAcceptableIndexExpression(index);
    if (operand.isInOptionalChain() || isAcceptable) return;
    // oxlint points at the `delete`.
    cx.report(cx.base.file.language.isOxlint ? expr : index, DYNAMIC_DELETE).drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const DYNAMIC_DELETE: Message = Message.new("dynamicDelete", "Do not delete dynamically computed property keys.");

function isAcceptableIndexExpression(property: Expr): boolean {
  const kind = property.kind();
  if (kind.kind === ExprKindTag.Number || kind.kind === ExprKindTag.String) return true;
  if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Minus) {
    if (kind.operand.kind().kind === ExprKindTag.Number) return true;
    return false;
  }
  return false;
}

/**
 * True if oxlint accepts it. That includes a template, with or without substitutions, and a type assertion, but not
 * `-(1)`.
 */
function oxlintIsAcceptableIndexExpression(property: Expr): boolean {
  const property2 = property.skipTypeWrappers();
  const kind = property2.kind();
  if (kind.kind === ExprKindTag.Number || kind.kind === ExprKindTag.String || kind.kind === ExprKindTag.Template) return true;
  if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Minus) {
    const operand = kind.operand;
    return operand.tag() === ExprTag.Number && !operand.isParenthesized();
  }
  return false;
}
