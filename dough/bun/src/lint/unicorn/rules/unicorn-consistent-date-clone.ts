"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { TypeNode } from "../../ast/ty.ts";
import type { Cx } from "../../context.ts";
import { fixerRemove } from "../../fix.ts";
import { getInnerExpression } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { Chain, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const GET_TIME_BIT: u32 = bitOfName("getTime");

/** Enforce consistent cloning of `Date` objects without unnecessary `.getTime()` calls. */
export class ConsistentDateClone implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "consistent-date-clone", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.New]);
  }

  static new(given: Lasting<Json[]>): ConsistentDateClone {
    return new ConsistentDateClone();
  }

  start(file: File): true | null {
    return mentionsBit(file, GET_TIME_BIT) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<ConsistentDateClone>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.New) return;
    const new_ = kind.value;
    if (new_.args().getLen(Expr) !== 1 || !new_.typeArgs().isEmpty(TypeNode)) return;
    const argument = new_.args().first(Expr);
    if (argument === null) return;
    const it = argument.asCall();
    if (!(it !== null && it.args().isEmpty(Expr) && it.chain() === Chain.No)) return;
    const callee = it.callee();
    const calleeKind = callee.kind();
    if (calleeKind.kind === ExprKindTag.Dot) {
      const obj = calleeKind.obj;
      if (
        calleeKind.name.name.is("getTime") &&
        !callee.isParenthesized() &&
        !argument.isParenthesized() &&
        getInnerExpression(new_.callee()).isIdent("Date")
      ) {
        cx.report(argument, UNNECESSARY_GET_TIME)
          .fix(fixer => pinned(fixerRemove(fixer, Span.after(obj.outerSpan(), argument.span().end))))
          .drop();
      }
    }
  }
}

const UNNECESSARY_GET_TIME: Message = Message.new("", "Unnecessary `.getTime()` call");
