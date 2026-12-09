"use on demand";
"use among threads";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow nested ternary expressions. */
export class NoNestedTernary implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-nested-ternary", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Cond]);
  }

  static new(given: Lasting<Json[]>): NoNestedTernary {
    return new NoNestedTernary();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoNestedTernary>>): void {
    const cond = e.asCond();
    if (cond !== null) {
      const [, yes, no] = cond;
      if (no.tag() === ExprTag.Cond || yes.tag() === ExprTag.Cond) cx.report(e, NO_NESTED_TERNARY).drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_NESTED_TERNARY: Message = Message.new("noNestedTernary", "Do not nest ternary expressions.");
