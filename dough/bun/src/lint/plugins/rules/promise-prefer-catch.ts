"use on demand";
"use among threads";
import { Expr } from "../../ast/expr.ts";
import { StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { getMemberExpr, staticPropertyName } from "../../oxlint/ast-util.ts";
import { THEN_BIT } from "./tables.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { Chain } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Prefer `catch` to `then(a, b)` and `then(null, b)`. */
export class PreferCatch implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Promise, "prefer-catch", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().methodCalls(["then"]);
  }

  static new(given: Lasting<Json[]>): PreferCatch {
    return new PreferCatch();
  }

  start(file: File): true | null {
    return mentionsBit(file, THEN_BIT) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferCatch>>): void {
    // Only a call that's a statement. In oxlint's AST a parenthesized expression or an optional chain isn't a call.
    const callExpr = e.asCall();
    if (callExpr !== null && callExpr.args().getLen(Expr) >= 2) {
      const member = getMemberExpr(callExpr.callee());
      const name = member !== null ? staticPropertyName(member) : null;
      if (name !== null && name.is("then")) {
        const parent = e.parent();
        if (parent.kind === NodeKind.Stmt && parent.value.tag() === StmtTag.Expr && !e.isParenthesized() && e.chain() === Chain.No) {
          cx.report(e, PREFER_CATCH).drop();
        }
      }
    }
  }
}

const PREFER_CATCH: Message = Message.new("", "Prefer `catch` to `then(a, b)` or `then(null, b)`");
