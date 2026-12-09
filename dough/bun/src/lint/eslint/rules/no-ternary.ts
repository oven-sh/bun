"use on demand";
"use among threads";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow ternary operators. */
export class NoTernary implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-ternary", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Cond]);
  }

  static new(given: Lasting<Json[]>): NoTernary {
    return new NoTernary();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoTernary>>): void {
    "use inline";
    cx.report(e, NO_TERNARY_OPERATOR).drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_TERNARY_OPERATOR: Message = Message.new("noTernaryOperator", "Ternary operator used.");
