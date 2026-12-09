"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import type { Expr } from "../../ast/expr.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { getInnerExpression } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { unicornConcat } from "../unicorn.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow nested ternary expressions. */
export class NoNestedTernary implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-nested-ternary", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Cond]);
  }

  static new(given: Lasting<Json[]>): NoNestedTernary {
    return new NoNestedTernary();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoNestedTernary>>): void {
    const parent = nodeAsExpr(e.parent());
    if (!(parent !== null && parent.tag() === ExprTag.Cond)) return;
    const cond = e.asCond();
    if (cond === null) return;
    const [test, yes, no] = cond;
    // Only the innermost one is reported.
    const all: Lasting<Expr[]> = [test, yes, no];
    if (all.some(x => getInnerExpression(x).tag() === ExprTag.Cond)) return;
    const expr2 = nodeAsExpr(parent.parent());
    const expr3 = expr2 !== null && expr2.tag() === ExprTag.Cond ? expr2 : null;
    if (expr3 !== null) {
      cx.report(e, DEEPLY_NESTED_TERNARY).drop();
      return;
    }
    if (!e.isParenthesized()) {
      const gone = pinned(
        cx
          .report(e, UNPARENTHESIZED_NESTED_TERNARY)
          .fix((fixer): Pinned<Fix> => fixerReplace<Expr, Pinned<Buf>>(fixer, e, unicornConcat([letters("("), e.text(), letters(")")]))),
      );
      gone.drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const UNPARENTHESIZED_NESTED_TERNARY: Message = Message.new("", "Unexpected nested ternary expression without parentheses.");
const DEEPLY_NESTED_TERNARY: Message = Message.new("", "Unexpected deeply nested ternary expression.");
