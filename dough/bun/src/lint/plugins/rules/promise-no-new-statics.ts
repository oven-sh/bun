"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { fixerRemove } from "../../fix.ts";
import { getMemberExpr, isReferenceToGlobalVariable, staticPropertyName } from "../../oxlint/ast-util.ts";
import { PROMISE_STATIC_METHODS } from "../oxlint/promise.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { PROMISE_BIT } from "../../tables.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallows calling new on static `Promise` methods. */
export class NoNewStatics implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Promise, "no-new-statics", Kind.Problem).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.New]);
  }

  static new(given: Lasting<Json[]>): NoNewStatics {
    return new NoNewStatics();
  }

  start(file: File): true | null {
    return mentionsBit(file, PROMISE_BIT) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoNewStatics>>): void {
    const callee = e.callee();
    const memberExpr = callee !== null ? getMemberExpr(callee) : null;
    if (memberExpr === null) return;
    const it = memberExpr.object();
    if (!(it !== null && it.isIdent("Promise") && !it.isParenthesized())) return;
    const propName = staticPropertyName(memberExpr);
    if (!(propName !== null && propName.isAny(PROMISE_STATIC_METHODS))) return;
    if (isReferenceToGlobalVariable(it)) {
      const start = e.span().start;
      const end = it.span().start;
      const gone = pinned(
        cx
          .report(Span.new(start, Math.max(end - 1, 0)), STATIC_PROMISE)
          .data("static_name", propName)
          .fix(fixer => pinned(fixerRemove(fixer, Span.new(start, end)))),
      );
      gone.drop();
    }
  }
}

const STATIC_PROMISE: Message = Message.new("", "Do not use `new` on `Promise.{{static_name}}`");
