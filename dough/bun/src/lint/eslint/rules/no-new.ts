"use on demand";
"use among threads";
import { NodeKind } from "../../../ahead.ts";
import type { Expr } from "../../ast/expr.ts";
import { StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow `new` operators outside of assignments or comparisons. */
export class NoNew implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-new", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.New]);
  }

  static new(given: Lasting<Json[]>): NoNew {
    return new NoNew();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoNew>>): void {
    const parent = e.parent();
    if (parent.kind === NodeKind.Stmt) {
      const statement = parent.value;
      if (statement.tag() === StmtTag.Expr) {
        // oxlint points at `new A`.
        const callee = e.callee();
        const location = callee !== null && cx.base.file.language.isOxlint ? e.span().to(callee.outerSpan()) : statement.span();
        cx.report(location, NO_NEW_STATEMENT).drop();
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_NEW_STATEMENT: Message = Message.new("noNewStatement", "Do not use 'new' for side effects.");
