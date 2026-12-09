"use on demand";
"use among threads";
import { Prop } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { BinOp, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Checks for comparisons between object and array literals. */
export class BadObjectLiteralComparison implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Oxc, "bad-object-literal-comparison", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withBinaries([BinOp.EqEq, BinOp.NotEq, BinOp.EqEqEq, BinOp.NotEqEq]);
  }

  static new(given: Lasting<Json[]>): BadObjectLiteralComparison {
    return new BadObjectLiteralComparison();
  }

  onBinary(e: Expr, cx: Pinned<Cx<BadObjectLiteralComparison>>): void {
    const binary2 = e.asBinary();
    if (binary2 === null) return;
    const [op, left, right] = binary2;
    const constResult = op === BinOp.NotEq || op === BinOp.NotEqEq ? "true" : "false";
    if (isEmptyObjectExpression(left) || isEmptyObjectExpression(right)) {
      cx.report(e, OBJECT_COMPARISON).data("const_result", constResult).drop();
    }
    if (isEmptyArrayExpression(left) || isEmptyArrayExpression(right)) {
      cx.report(e, ARRAY_COMPARISON).data("const_result", constResult).drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const OBJECT_COMPARISON: Message = Message.new("", "Unexpected object literal comparison.");
const ARRAY_COMPARISON: Message = Message.new("", "Unexpected array literal comparison.");

function isEmptyObjectExpression(e: Expr): boolean {
  let tag = e.tag() === ExprTag.Object;
  if (tag) {
    const kind = e.kind();
    tag = kind.kind === ExprKindTag.Object && kind.value.isEmpty(Prop);
  }
  return tag && !e.isParenthesized();
}

function isEmptyArrayExpression(e: Expr): boolean {
  let tag = e.tag() === ExprTag.Array;
  if (tag) {
    const kind = e.kind();
    tag = kind.kind === ExprKindTag.Array && kind.value.isEmpty(Expr);
  }
  return tag && !e.isParenthesized();
}
