"use on demand";
"use among threads";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { REQUIRE_BIT } from "../../tables.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow `new` operators with calls to `require`. */
export class NoNewRequire implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-new-require", Kind.Suggestion).deprecated();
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
    if (e.asNew()?.callee().isIdent("require") === true) cx.report(e, NO_NEW_REQUIRE).drop();
  }
}

const NO_NEW_REQUIRE: Message = Message.new("noNewRequire", "Unexpected use of new with require.");
