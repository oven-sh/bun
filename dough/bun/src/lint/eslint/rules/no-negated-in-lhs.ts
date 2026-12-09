"use on demand";
"use among threads";
import { ExprKindTag } from "../../../ahead.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { BinOp, ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow negating the left operand in `in` expressions. */
export class NoNegatedInLhs implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-negated-in-lhs", Kind.Problem).deprecated();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Binary]);
  }

  static new(given: Lasting<Json[]>): NoNegatedInLhs {
    return new NoNegatedInLhs();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoNegatedInLhs>>): void {
    const kind = e.kind();
    if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.In) {
      const kind2 = kind.left.kind();
      if (kind2.kind === ExprKindTag.Unary && kind2.op === UnOp.Not) cx.report(e, NEGATED_LHS).drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const NEGATED_LHS: Message = Message.new("negatedLHS", "The 'in' expression's left operand is negated.");
