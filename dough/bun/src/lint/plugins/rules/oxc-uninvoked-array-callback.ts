"use on demand";
"use among threads";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { getInnerExpression } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { ARRAY_BIT } from "../../tables.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** This rule applies when an Array function has a callback argument used for an array with empty slots. */
export class UninvokedArrayCallback implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Oxc, "uninvoked-array-callback", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.New]);
  }

  static new(given: Lasting<Json[]>): UninvokedArrayCallback {
    return new UninvokedArrayCallback();
  }

  start(file: File): true | null {
    return mentionsBit(file, ARRAY_BIT) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<UninvokedArrayCallback>>): void {
    const newExpr = e.asNew();
    if (newExpr === null) return;
    let holds: boolean = !getInnerExpression(newExpr.callee()).isIdent("Array") || newExpr.args().getLen(Expr) !== 1;
    if (!holds) {
      const it = newExpr.args().first(Expr);
      holds = !(it !== null && it.tag() === ExprTag.Number && !it.isParenthesized());
    }
    if (holds || e.isParenthesized()) return;
    const parent = e.parent();
    if (parent.kind !== NodeKind.Expr) return;
    const member = parent.value;
    const kind = member.kind();
    let propertySpan: Span;
    if (kind.kind === ExprKindTag.Dot) propertySpan = kind.name.span();
    else if (kind.kind === ExprKindTag.Index) propertySpan = kind.index.outerSpan();
    else return;
    const memberParent = member.parent();
    if (memberParent.kind === NodeKind.Expr) {
      const parent = memberParent.value;
      const call = parent.asCall();
      if (call !== null && !member.isParenthesized() && !member.isChainRoot()) {
        const it = call.args().first(Expr);
        if (it !== null && it.tag() === ExprTag.Fn && !it.isParenthesized()) {
          cx.report(propertySpan, UNINVOKED_ARRAY_CALLBACK)
            .firstLabel_2("this callback will not be invoked")
            .label(e, "because this is an array with only empty slots")
            .drop();
        }
      }
    }
  }
}

const UNINVOKED_ARRAY_CALLBACK: Message = Message.new("", "Uninvoked array callback");
