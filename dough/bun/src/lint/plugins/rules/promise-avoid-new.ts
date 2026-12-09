"use on demand";
"use among threads";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { isReferenceToGlobalVariable } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { PROMISE_BIT } from "../../tables.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow creating promises with `new Promise()`. */
export class AvoidNew implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Promise, "avoid-new", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.New]);
  }

  static new(given: Lasting<Json[]>): AvoidNew {
    return new AvoidNew();
  }

  start(file: File): true | null {
    return mentionsBit(file, PROMISE_BIT) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<AvoidNew>>): void {
    const it = e.callee();
    if (it !== null && it.isIdent("Promise") && !it.isParenthesized() && isReferenceToGlobalVariable(it)) {
      cx.report(e, AVOID_NEW_PROMISE).drop();
    }
  }
}

const AVOID_NEW_PROMISE: Message = Message.new("", "Avoid creating new promises");
