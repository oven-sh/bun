"use on demand";
"use among threads";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { isSpecificId } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { REQUIRE_BIT } from "../../tables.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Warn about calling `new` on `require`. */
export class NoNewRequire implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Node, "no-new-require", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.New]);
  }

  static new(given: Lasting<Json[]>): NoNewRequire {
    return new NoNewRequire();
  }

  start(file: File): true | null {
    return mentionsBit(file, REQUIRE_BIT) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoNewRequire>>): void {
    const callee = e.callee();
    if (callee !== null && isSpecificId(callee, "require")) cx.report(e, NO_NEW_REQUIRE).drop();
  }
}

const NO_NEW_REQUIRE: Message = Message.new("", "Unexpected use of `new` operator with `require`");
